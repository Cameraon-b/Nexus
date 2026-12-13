using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Nexus.Infrastructure;

namespace Nexus.Tests;

public class AgentPermissionTests
{
    public static IEnumerable<object[]> Configurations => Enumerable.Range(0, 16).Select(i => new object[] { i });
    internal static async Task<JsonElement> Policy(TestWorkspace w, Guid id)
    {
        var list = await w.Client.GetFromJsonAsync<JsonElement>("/api/admin/agents");
        return list.EnumerateArray().Single(a => a.GetProperty("agent").GetProperty("id").GetGuid() == id).GetProperty("permissions");
    }
    internal static async Task<HttpResponseMessage> Save(TestWorkspace w, Guid id, int bits, Guid? version = null) =>
        await w.Client.PostAsJsonAsync($"/api/admin/agents/{id}/permissions", new
        {
            expectedVersion = version ?? (await Policy(w, id)).GetProperty("version").GetGuid(),
            readPublic = (bits & 1) != 0, readDirect = (bits & 2) != 0,
            draftPublic = (bits & 4) != 0, draftDirect = (bits & 8) != 0
        });
    internal static NexusDb Db(TestWorkspace w) => new(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);

    [Theory]
    [MemberData(nameof(Configurations))]
    public async Task All_sixteen_independent_states_gate_classes_sources_and_minimal_outcomes(int bits)
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w, grantLegacyPermissions: false);
        var other = await IntegrationInboxTests.Agent(w, "Other");
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        var initial = await Policy(w, aid);
        Assert.All(new[] { "readPublic", "readDirect", "draftPublic", "draftDirect" }, key => Assert.False(initial.GetProperty(key).GetBoolean()));
        using var bearer = IntegrationInboxTests.Bearer(w, agent);
        var direct = await IntegrationInboxTests.Direct(w, aid);
        var unrelated = await IntegrationInboxTests.Direct(w, other.GetProperty("agent").GetProperty("id").GetGuid());
        var main = await IntegrationInboxTests.Send(w, "main", "Public input");
        var dm = await IntegrationInboxTests.Send(w, direct, "Direct input");
        await IntegrationInboxTests.Send(w, unrelated, "Other private input");
        var topicResponse = await w.Client.PostAsJsonAsync("/api/conversations/topical", new { title = "Topic", openingMessage = "Topic input", clientRequestId = Guid.NewGuid() });
        topicResponse.EnsureSuccessStatusCode();
        var topic = (await topicResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("conversation").GetProperty("id").GetString()!;
        (await Save(w, aid, bits)).EnsureSuccessStatusCode();
        var inbox = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/inbox");
        var messages = inbox.GetProperty("messages").EnumerateArray().ToArray();
        Assert.Equal(((bits & 1) != 0 ? 2 : 0) + ((bits & 2) != 0 ? 1 : 0), messages.Length);
        Assert.DoesNotContain(messages, m => m.GetProperty("conversationId").GetString() == unrelated);
        Assert.Equal(5, (await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/me")).EnumerateObject().Count());
        foreach (var (cid, source, read, draft) in new[] { ("main", main.GetProperty("id").GetGuid(), 1, 4), (direct, dm.GetProperty("id").GetGuid(), 2, 8), (topic, Guid.NewGuid(), 1, 4) })
        {
            var request = new { conversationId = cid, body = "Proposal", clientRequestId = Guid.NewGuid() };
            var response = await bearer.PostAsJsonAsync("/api/integrations/drafts", request);
            Assert.Equal((bits & draft) != 0 ? HttpStatusCode.OK : HttpStatusCode.Forbidden, response.StatusCode);
            if (response.IsSuccessStatusCode) AssertMinimal(await response.Content.ReadFromJsonAsync<JsonElement>());
            if (cid == topic) continue;
            var sourced = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = cid, body = "Source proposal", clientRequestId = Guid.NewGuid(), sourceMessageId = source });
            Assert.Equal((bits & draft) != 0 && (bits & read) != 0 ? HttpStatusCode.OK : HttpStatusCode.Forbidden, sourced.StatusCode);
            if ((bits & draft) != 0 && (bits & read) == 0)
            {
                var invented = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = cid, body = "Source proposal", clientRequestId = Guid.NewGuid(), sourceMessageId = Guid.NewGuid() });
                Assert.Equal(await sourced.Content.ReadAsStringAsync(), await invented.Content.ReadAsStringAsync());
            }
        }
        var denied = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = unrelated, body = "No", clientRequestId = Guid.NewGuid() });
        var unknown = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = "unknown", body = "No", clientRequestId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal(await denied.Content.ReadAsStringAsync(), await unknown.Content.ReadAsStringAsync());
        (await Save(w, aid, 0)).EnsureSuccessStatusCode();
        var statuses = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/drafts");
        Assert.All(statuses.EnumerateArray(), AssertMinimal);
        await using var db = Db(w);
        Assert.All(await db.MessageDrafts.Where(d => d.AuthorId == aid).ToArrayAsync(), d => Assert.Equal("pending", d.State));
        Assert.False(await db.Messages.AnyAsync(m => m.AuthorId == aid));
    }
    private static void AssertMinimal(JsonElement draft) => Assert.Equal(
        new[] { "clientRequestId", "createdAt", "deliveredMessageId", "id", "resolvedAt", "state" }, draft.EnumerateObject().Select(p => p.Name).Order().ToArray());

    [Fact]
    public async Task Mixed_cursor_revocation_historical_grants_and_retry_do_not_grant_authority()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        using var bearer = IntegrationInboxTests.Bearer(w, agent);
        var cid = await IntegrationInboxTests.Direct(w, aid);
        await IntegrationInboxTests.Send(w, "main", "First public");
        await IntegrationInboxTests.Send(w, cid, "Historical direct");
        await IntegrationInboxTests.Send(w, "main", "Last public");
        var first = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/inbox?limit=1");
        var publicCursor = first.GetProperty("nextCursor").GetString();
        var second = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/inbox?limit=1&after=" + publicCursor);
        var directCursor = second.GetProperty("nextCursor").GetString();
        var payload = new { conversationId = cid, body = "Pending", clientRequestId = Guid.NewGuid() };
        (await bearer.PostAsJsonAsync("/api/integrations/drafts", payload)).EnsureSuccessStatusCode();
        (await Save(w, aid, 1)).EnsureSuccessStatusCode();
        var denied = await bearer.GetAsync("/api/integrations/inbox?after=" + directCursor);
        var invalid = await bearer.GetAsync("/api/integrations/inbox?after=invalid");
        Assert.Equal(HttpStatusCode.BadRequest, denied.StatusCode);
        Assert.Equal(await invalid.Content.ReadAsStringAsync(), await denied.Content.ReadAsStringAsync());
        var tail = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/inbox?after=" + publicCursor);
        Assert.Single(tail.GetProperty("messages").EnumerateArray());
        Assert.Equal(HttpStatusCode.Forbidden, (await bearer.PostAsJsonAsync("/api/integrations/drafts", payload)).StatusCode);
        (await Save(w, aid, 3)).EnsureSuccessStatusCode();
        var granted = await bearer.GetFromJsonAsync<JsonElement>("/api/integrations/inbox?after=" + publicCursor);
        Assert.Equal(2, granted.GetProperty("messages").GetArrayLength());
        Assert.Contains(granted.GetProperty("messages").EnumerateArray(), m => m.GetProperty("body").GetString() == "Historical direct");
    }

    [Fact]
    public async Task Admin_closed_payload_conflicts_and_atomic_audit()
    {
        await using var w = await TestWorkspace.Create(); var admin = await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w, grantLegacyPermissions: false);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        var version = (await Policy(w, aid)).GetProperty("version").GetGuid();
        var path = $"/api/admin/agents/{aid}/permissions";
        foreach (var json in new[] { "{}", "{\"expectedVersion\":\"" + version + "\",\"readPublic\":true}", "{\"expectedVersion\":\"" + version + "\",\"readPublic\":true,\"readDirect\":false,\"draftPublic\":false,\"draftDirect\":false,\"extra\":true}", "{\"expectedVersion\":\"" + version + "\",\"readPublic\":null,\"readDirect\":false,\"draftPublic\":false,\"draftDirect\":false}" })
            Assert.Equal(HttpStatusCode.BadRequest, (await w.Client.PostAsync(path, new StringContent(json, Encoding.UTF8, "application/json"))).StatusCode);
        using var anonymous = w.Host.CreateClient(); await TestWorkspace.Csrf(anonymous);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync(path, new { expectedVersion = version, readPublic = true, readDirect = true, draftPublic = true, draftDirect = true })).StatusCode);
        using var bearer = IntegrationInboxTests.Bearer(w, agent);
        Assert.Equal(HttpStatusCode.BadRequest, (await bearer.PostAsJsonAsync(path, new { expectedVersion = version, readPublic = true, readDirect = true, draftPublic = true, draftDirect = true })).StatusCode);
        await TestWorkspace.Csrf(bearer);
        Assert.Equal(HttpStatusCode.Unauthorized, (await bearer.PostAsJsonAsync(path, new { expectedVersion = version, readPublic = true, readDirect = true, draftPublic = true, draftDirect = true })).StatusCode);
        var saves = await Task.WhenAll(Save(w, aid, 1, version), Save(w, aid, 2, version));
        Assert.Equal(new[] { HttpStatusCode.OK, HttpStatusCode.Conflict }, saves.Select(r => r.StatusCode).Order().ToArray());
        await using var db = Db(w);
        var audit = await db.AgentPermissionChanges.SingleAsync();
        Assert.Equal(admin.GetProperty("id").GetGuid(), audit.ActorAccountId);
        Assert.Equal(admin.GetProperty("participantId").GetGuid(), audit.ActorParticipantId);
        Assert.Equal(aid, audit.AgentId); Assert.NotEqual(default, audit.CommittedAt);
        Assert.False(JsonDocument.Parse(audit.Before).RootElement.GetProperty("ReadPublic").GetBoolean());
        Assert.DoesNotContain("token", audit.Before + audit.After, StringComparison.OrdinalIgnoreCase);
        // A failed audit insert must roll back the policy update too.
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"AgentPermissionChanges\" ADD CONSTRAINT test_reject CHECK (false) NOT VALID");
        var before = await Policy(w, aid);
        Assert.Equal(HttpStatusCode.InternalServerError, (await Save(w, aid, 15)).StatusCode);
        Assert.Equal(before.ToString(), (await Policy(w, aid)).ToString());
        Assert.Equal(1, await db.AgentPermissionChanges.CountAsync());
    }

    [Theory]
    [InlineData("ordinary")]
    [InlineData("account")]
    [InlineData("participant")]
    [InlineData("inactive")]
    public async Task Permission_save_requires_both_admin_flags_and_active_human(string change)
    {
        await using var w = await TestWorkspace.Create(); var admin = await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w, grantLegacyPermissions: false);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        var version = (await Policy(w, aid)).GetProperty("version").GetGuid();
        await using var db = Db(w);
        if (change is "account" or "ordinary") await db.Accounts.Where(a => a.Id == admin.GetProperty("id").GetGuid()).ExecuteUpdateAsync(s => s.SetProperty(a => a.IsAdmin, false));
        if (change is "participant" or "ordinary") await db.Participants.Where(p => p.Id == admin.GetProperty("participantId").GetGuid()).ExecuteUpdateAsync(s => s.SetProperty(p => p.IsAdmin, false));
        if (change == "inactive") await db.Participants.Where(p => p.Id == admin.GetProperty("participantId").GetGuid()).ExecuteUpdateAsync(s => s.SetProperty(p => p.State, "inactive"));
        Assert.Equal(HttpStatusCode.Forbidden, (await Save(w, aid, 15, version)).StatusCode);
        Assert.False(await db.AgentPermissionChanges.AnyAsync());
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("invalid")]
    [InlineData("inactive")]
    [InlineData("revoked")]
    [InlineData("membership")]
    public async Task Invalid_policy_or_identity_or_resource_precedes_grants(string change)
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var agent = await IntegrationInboxTests.Agent(w);
        var aid = agent.GetProperty("agent").GetProperty("id").GetGuid();
        using var bearer = IntegrationInboxTests.Bearer(w, agent);
        await IntegrationInboxTests.Send(w, "main", "Hidden");
        await using var db = Db(w);
        if (change == "missing") await db.AgentPermissions.Where(p => p.ParticipantId == aid).ExecuteDeleteAsync();
        if (change == "invalid")
        {
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"AgentPermissions\" DROP CONSTRAINT \"CK_AgentPermissions_Version\"");
            await db.AgentPermissions.Where(p => p.ParticipantId == aid).ExecuteUpdateAsync(s => s.SetProperty(p => p.SchemaVersion, 9));
        }
        if (change == "inactive") await db.Participants.Where(p => p.Id == aid).ExecuteUpdateAsync(s => s.SetProperty(p => p.State, "inactive"));
        if (change == "revoked") (await w.Client.PostAsJsonAsync($"/api/admin/integration-tokens/{agent.GetProperty("token").GetProperty("id").GetGuid()}/revoke", new { })).EnsureSuccessStatusCode();
        if (change == "membership") await db.Memberships.Where(m => m.ParticipantId == aid && m.ConversationId == "main").ExecuteDeleteAsync();
        var response = await bearer.GetAsync("/api/integrations/inbox");
        Assert.Equal(change is "inactive" or "revoked" ? HttpStatusCode.Unauthorized : HttpStatusCode.OK, response.StatusCode);
        if (response.IsSuccessStatusCode) Assert.Empty((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("messages").EnumerateArray());
        var draft = await bearer.PostAsJsonAsync("/api/integrations/drafts", new { conversationId = "main", body = "No", clientRequestId = Guid.NewGuid() });
        Assert.Equal(change is "inactive" or "revoked" ? HttpStatusCode.Unauthorized : HttpStatusCode.Forbidden, draft.StatusCode);
    }
}
