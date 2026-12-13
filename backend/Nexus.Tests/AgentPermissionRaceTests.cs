using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Nexus.Tests;

public class AgentPermissionRaceTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Save_connector_and_direct_commit_in_both_participant_uuid_orders(bool agentFirst)
    {
        await using var w = await TestWorkspace.Create();
        var user = await w.Bootstrap();
        var actorId = user.GetProperty("participantId").GetGuid();
        var aid = Guid.Parse(agentFirst ? "00000000-0000-0000-0000-000000000001" : "ffffffff-ffff-ffff-ffff-ffffffffffff");
        Assert.Equal(agentFirst, string.CompareOrdinal(aid.ToString("N"), actorId.ToString("N")) < 0);
        var raw = "nexus_int_" + new string('a', 64);
        var policy = new Nexus.Domain.AgentPermissions { ParticipantId = aid };
        await using (var db = AgentPermissionTests.Db(w))
        {
            db.Participants.Add(new Nexus.Domain.Participant { Id = aid, Name = "Ordered agent", Kind = "agent", Availability = "unknown" });
            db.AgentPermissions.Add(policy);
            db.IntegrationTokens.Add(new Nexus.Domain.IntegrationToken { ParticipantId = aid, Label = "Race", TokenHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(raw))) });
            await db.SaveChangesAsync();
        }
        var gate = new HeldAgentFenceGate();
        using var host = w.NewHost(gate); using var connector = host.CreateClient();
        connector.DefaultRequestHeaders.Authorization = new("Bearer", raw);
        var reading = connector.GetAsync("/api/integrations/me");
        Task<HttpResponseMessage>? saving = null, direct = null;
        try
        {
            await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(15));
            saving = w.Client.PostAsJsonAsync($"/api/admin/agents/{aid}/permissions", new
            {
                expectedVersion = policy.Version, readPublic = true, readDirect = false, draftPublic = false, draftDirect = false
            });
            // A real advisory lock wait establishes save is inside its transaction.
            await WaitForDatabaseWait(w, "%pg_advisory_xact_lock%");
            direct = w.Client.PostAsJsonAsync("/api/conversations/direct", new { participantId = aid });
            // Before correction Direct waits behind save's actor SHARE (and, for low
            // agent UUID, holds agent UPDATE). After correction it can commit now.
            await WaitForDatabaseWait(w, "%ORDER BY%FOR UPDATE%", direct);
        }
        finally { gate.Release.TrySetResult(); }
        var results = await Task.WhenAll(reading, saving!, direct!).WaitAsync(TimeSpan.FromSeconds(20));
        foreach (var response in results) response.EnsureSuccessStatusCode();
        await using var verify = AgentPermissionTests.Db(w);
        var committed = await verify.AgentPermissions.SingleAsync(p => p.ParticipantId == aid);
        Assert.True(committed.ReadPublic);
        Assert.NotEqual(policy.Version, committed.Version);
        Assert.Single(await verify.AgentPermissionChanges.Where(c => c.AgentId == aid).ToArrayAsync());
        Assert.Equal("available", (await verify.Participants.SingleAsync(p => p.Id == aid)).Availability);
    }

    private static async Task WaitForDatabaseWait(TestWorkspace w, string query, Task? completed = null)
    {
        await using var connection = new Npgsql.NpgsqlConnection(w.Connection); await connection.OpenAsync();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (true)
        {
            await using var command = new Npgsql.NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE @query AND pid<>pg_backend_pid())", connection);
            command.Parameters.AddWithValue("query", query);
            if ((bool)(await command.ExecuteScalarAsync(deadline.Token))! || completed?.IsCompleted == true) return;
            await Task.Yield(); deadline.Token.ThrowIfCancellationRequested();
        }
    }

    private sealed class HeldAgentFenceGate : DbCommandInterceptor
    {
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public override async ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("pg_advisory_xact_lock")) { Reached.TrySetResult(); await Release.Task.WaitAsync(cancellationToken); }
            return result;
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Revocation_before_approval_policy_lock_preserves_pending_and_rejection(bool direct)
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        using var bearer = IntegrationInboxTests.Bearer(w, agent);
        var cid = direct ? await IntegrationInboxTests.Direct(w, aid) : "main";
        var proposed = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = cid, body = "Pending", clientRequestId = Guid.NewGuid() });
        var id = (await proposed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var gate = new PolicyGate(after: false);
        using var host = w.NewHost(gate); using var client = host.CreateClient();
        await Login(client); gate.Armed = true;
        var deciding = client.PostAsJsonAsync($"/api/admin/approvals/{id}/decision", new { outcome = "approved", clientRequestId = Guid.NewGuid() });
        try
        {
            await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(15));
            (await AgentPermissionTests.Save(w, aid, 3)).EnsureSuccessStatusCode();
        }
        finally { gate.Release.TrySetResult(); }
        Assert.Equal(HttpStatusCode.Conflict, (await deciding).StatusCode);
        await using var db = AgentPermissionTests.Db(w);
        Assert.Equal("pending", (await db.MessageDrafts.SingleAsync(d => d.Id == id)).State);
        Assert.False(await db.ApprovalDecisions.AnyAsync());
        (await w.Client.PostAsJsonAsync($"/api/admin/approvals/{id}/decision", new { outcome = "rejected", clientRequestId = Guid.NewGuid() })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Approval_policy_share_fences_save_and_exact_retry_survives_revocation()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        var id = await ApprovalApiTests.Propose(w, agent);
        var gate = new PolicyGate(after: true);
        using var host = w.NewHost(gate); using var client = host.CreateClient();
        await Login(client); gate.Armed = true;
        var payload = new { outcome = "approved", clientRequestId = Guid.NewGuid() };
        var deciding = client.PostAsJsonAsync($"/api/admin/approvals/{id}/decision", payload);
        Task<HttpResponseMessage>? saving = null;
        try
        {
            await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(15));
            saving = AgentPermissionTests.Save(w, aid, 0);
            // Observe the actual PostgreSQL lock wait, not elapsed-time assertions.
            await WaitForPolicyWait(w);
            Assert.False(saving.IsCompleted);
        }
        finally { gate.Release.TrySetResult(); }
        var committed = await deciding; committed.EnsureSuccessStatusCode();
        (await saving!.WaitAsync(TimeSpan.FromSeconds(15))).EnsureSuccessStatusCode();
        var retry = await w.Client.PostAsJsonAsync($"/api/admin/approvals/{id}/decision", payload);
        retry.EnsureSuccessStatusCode();
        Assert.Equal(await committed.Content.ReadAsStringAsync(), await retry.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Save_wins_against_connector_already_authenticated_before_fence()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        var gate = new AgentFenceGate(); using var host = w.NewHost(gate); using var client = host.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", agent.GetProperty("rawToken").GetString());
        gate.Armed = true;
        var proposing = client.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = "main", body = "No", clientRequestId = Guid.NewGuid() });
        try { await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(15)); (await AgentPermissionTests.Save(w, aid, 0)).EnsureSuccessStatusCode(); }
        finally { gate.Release.TrySetResult(); }
        Assert.Equal(HttpStatusCode.Forbidden, (await proposing).StatusCode);
    }

    private static async Task Login(HttpClient client)
    {
        await TestWorkspace.Csrf(client);
        (await client.PostAsJsonAsync("/api/auth/login", TestWorkspace.Credentials)).EnsureSuccessStatusCode();
        await TestWorkspace.Csrf(client);
    }
    private static async Task WaitForPolicyWait(TestWorkspace w)
    {
        await using var connection = new Npgsql.NpgsqlConnection(w.Connection); await connection.OpenAsync();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (true)
        {
            await using var command = new Npgsql.NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%AgentPermissions%' AND pid<>pg_backend_pid())", connection);
            if ((bool)(await command.ExecuteScalarAsync(deadline.Token))!) return;
            await Task.Yield(); deadline.Token.ThrowIfCancellationRequested();
        }
    }
    private sealed class PolicyGate(bool after) : DbCommandInterceptor
    {
        public bool Armed;
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private bool Match(DbCommand c) => Armed && c.CommandText.Contains("FROM \"AgentPermissions\"") && c.CommandText.Contains("FOR SHARE");
        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (!after && Match(command)) { Reached.TrySetResult(); await Release.Task.WaitAsync(cancellationToken); }
            return result;
        }
        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData, DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (after && Match(command)) { Reached.TrySetResult(); await Release.Task.WaitAsync(cancellationToken); }
            return result;
        }
    }
    private sealed class AgentFenceGate : DbCommandInterceptor
    {
        public bool Armed;
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (Armed && command.CommandText.Contains("pg_advisory_xact_lock")) { Reached.TrySetResult(); await Release.Task.WaitAsync(cancellationToken); }
            return result;
        }
    }
}
