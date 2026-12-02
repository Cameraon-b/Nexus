using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Nexus.Infrastructure;

namespace Nexus.Tests;

public partial class UnreadTests
{
    private static async Task<Guid> Post(HttpClient client, string conversation = "main")
    {
        var response = await client.PostAsJsonAsync($"/api/conversations/{conversation}/messages", new { body = "Delivered", clientRequestId = Guid.NewGuid() });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    [Fact]
    public async Task Delivery_created_before_grant_but_persisted_after_baseline_is_not_skipped()
    {
        await using var w = await TestWorkspace.Create();
        var admin = await w.Bootstrap();
        await using var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);
        var author = await db.Participants.SingleAsync(p => p.IsAdmin);
        var delayed = Nexus.Domain.Message.Deliver("main", author.Id, "Delayed delivery", Guid.NewGuid());
        await Post(w.Client);
        using var reader = w.Host.CreateClient();
        await TestWorkspace.Csrf(reader);
        (await reader.PostAsJsonAsync("/api/auth/register", new { email = "cutoff@example.test", displayName = "Cutoff", password = "Reader-test-passphrase!8" })).EnsureSuccessStatusCode();
        db.Messages.Add(delayed);
        await db.SaveChangesAsync();
        var home = await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(1, home.GetProperty("conversation").GetProperty("unreadCount").GetInt32());
    }

    [Fact]
    public async Task Read_acknowledgement_is_authorized_monotonic_and_persisted()
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        await Post(w.Client); // Registration must baseline this history.
        using var other = w.Host.CreateClient();
        await TestWorkspace.Csrf(other);
        (await other.PostAsJsonAsync("/api/auth/register", new { email = "reader@example.test", displayName = "Reader", password = "Reader-test-passphrase!8" })).EnsureSuccessStatusCode();
        await TestWorkspace.Csrf(other);
        var first = await Post(w.Client);
        var second = await Post(w.Client);
        var own = await Post(other);
        var latest = await Post(w.Client);
        var home = await other.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(3, home.GetProperty("conversation").GetProperty("unreadCount").GetInt32());
        foreach (var id in new[] { second, second, first })
        {
            var ack = await other.PostAsJsonAsync("/api/conversations/main/read", new { messageId = id });
            ack.EnsureSuccessStatusCode();
            Assert.True(ack.Headers.CacheControl?.NoStore);
            var result = await ack.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(second, result.GetProperty("messageId").GetGuid());
            Assert.Equal(1, result.GetProperty("unreadCount").GetInt32());
        }
        var topicResponse = await w.Client.PostAsJsonAsync("/api/conversations/topical", new { title = "Elsewhere", description = "", openingMessage = "Not Main", clientRequestId = Guid.NewGuid() });
        topicResponse.EnsureSuccessStatusCode();
        var topic = await topicResponse.Content.ReadFromJsonAsync<JsonElement>();
        var wrongId = topic.GetProperty("openingMessage").GetProperty("id").GetGuid();
        foreach (var id in new[] { wrongId, Guid.NewGuid() })
            Assert.Equal(System.Net.HttpStatusCode.NotFound, (await other.PostAsJsonAsync("/api/conversations/main/read", new { messageId = id })).StatusCode);
        using var anonymous = w.Host.CreateClient();
        await TestWorkspace.Csrf(anonymous);
        Assert.Equal(System.Net.HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync("/api/conversations/main/read", new { messageId = latest })).StatusCode);
        other.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await other.PostAsJsonAsync("/api/conversations/main/read", new { messageId = latest })).StatusCode);
        await TestWorkspace.Csrf(other);
        using var fresh = w.Host.CreateClient();
        await TestWorkspace.Csrf(fresh);
        (await fresh.PostAsJsonAsync("/api/auth/login", new { email = "reader@example.test", password = "Reader-test-passphrase!8" })).EnsureSuccessStatusCode();
        home = await fresh.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(1, home.GetProperty("conversation").GetProperty("unreadCount").GetInt32());
        using var bearer = IntegrationInboxTests.Bearer(w, await IntegrationInboxTests.Agent(w));
        await TestWorkspace.Csrf(bearer);
        Assert.Equal(System.Net.HttpStatusCode.Unauthorized, (await bearer.PostAsJsonAsync("/api/conversations/main/read", new { messageId = latest })).StatusCode);
    }

    [Fact]
    public async Task Migration_baselines_history_but_later_agent_delivery_is_unread()
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        var draftId = await ApprovalApiTests.Propose(w, await IntegrationInboxTests.Agent(w));
        var posted = await w.Client.PostAsJsonAsync("/api/conversations/main/messages", new { body = "Baseline history", clientRequestId = Guid.NewGuid() });
        posted.EnsureSuccessStatusCode();
        await using (var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options))
        {
            await db.Database.MigrateAsync("20261122043002_ApprovalGovernance");
            await db.Database.MigrateAsync();
        }
        var home = await w.Client.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(0, home.GetProperty("conversation").GetProperty("unreadCount").GetInt32());
        var approved = await w.Client.PostAsJsonAsync($"/api/admin/approvals/{draftId}/decision", new { outcome = "approved", clientRequestId = Guid.NewGuid() });
        approved.EnsureSuccessStatusCode();
        home = await w.Client.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(1, home.GetProperty("conversation").GetProperty("unreadCount").GetInt32());
    }

    [Fact]
    public async Task Characterization_draft_approved_after_loaded_boundary_uses_delivery_order()
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        var draftId = await ApprovalApiTests.Propose(w, await IntegrationInboxTests.Agent(w));
        var posted = await w.Client.PostAsJsonAsync("/api/conversations/main/messages", new { body = "Later delivered boundary", clientRequestId = Guid.NewGuid() });
        posted.EnsureSuccessStatusCode();
        var loaded = await w.Client.GetFromJsonAsync<JsonElement>("/api/conversations/main/messages");
        var boundaryId = loaded.EnumerateArray().Last().GetProperty("id").GetGuid();
        var approved = await w.Client.PostAsJsonAsync($"/api/admin/approvals/{draftId}/decision", new { outcome = "approved", clientRequestId = Guid.NewGuid() });
        approved.EnsureSuccessStatusCode();
        await using var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);
        var draft = await db.MessageDrafts.SingleAsync(d => d.Id == draftId);
        var boundary = await db.Messages.SingleAsync(m => m.Id == boundaryId);
        var ordered = await db.Messages.Where(m => m.ConversationId == "main").OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).ToArrayAsync();
        var released = Assert.Single(ordered, m => m.SourceDraftId == draftId);
        Assert.True(draft.CreatedAt <= boundary.CreatedAt);
        Assert.True(Array.IndexOf(ordered, released) > Array.FindIndex(ordered, m => m.Id == boundaryId));
    }
}
