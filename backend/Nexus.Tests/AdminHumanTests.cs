using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using Microsoft.Extensions.Configuration;

namespace Nexus.Tests;

public class AdminHumanTests
{
    private static readonly object Human = new { email = " Human@Example.Test ", displayName = " Second Human ", password = "Human-only-long-passphrase!8" };
    private static async Task<long> Count(TestWorkspace w, string table)
    {
        await using var db = new NpgsqlConnection(w.Connection); await db.OpenAsync();
        await using var command = new NpgsqlCommand($"SELECT COUNT(*) FROM \"{table}\"", db);
        return (long)(await command.ExecuteScalarAsync())!;
    }
    [Fact]
    public async Task Admin_creation_is_narrow_sessionless_and_new_human_can_login()
    {
        await using var w = await TestWorkspace.Create(); var admin = await w.Bootstrap();
        var response = await w.Client.PostAsJsonAsync("/api/admin/humans", Human);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        var user = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(new[] { "displayName", "email", "id", "isAdmin", "participantId" }, user.EnumerateObject().Select(p => p.Name).Order().ToArray());
        Assert.False(user.GetProperty("isAdmin").GetBoolean());
        Assert.Equal("human@example.test", user.GetProperty("email").GetString());
        Assert.Equal("Second Human", user.GetProperty("displayName").GetString());
        Assert.Equal(1, await Count(w, "Sessions"));
        Assert.Equal(admin.GetProperty("id").GetGuid(), (await w.Client.GetFromJsonAsync<JsonElement>("/api/auth/me")).GetProperty("id").GetGuid());
        using var other = w.Host.CreateClient(); await TestWorkspace.Csrf(other);
        (await other.PostAsJsonAsync("/api/auth/login", new {email="human@example.test",password="Human-only-long-passphrase!8"})).EnsureSuccessStatusCode();
        Assert.False((await other.GetFromJsonAsync<JsonElement>("/api/auth/me")).GetProperty("isAdmin").GetBoolean());
        var home=await other.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        var participant=home.GetProperty("participants").EnumerateArray().Single(p=>p.GetProperty("id").GetGuid()==user.GetProperty("participantId").GetGuid());
        Assert.Equal("human",participant.GetProperty("kind").GetString());Assert.Equal("active",participant.GetProperty("state").GetString());Assert.False(participant.GetProperty("isAdmin").GetBoolean());
        Assert.Equal(2, await Count(w, "Accounts")); Assert.Equal(2, await Count(w, "Participants"));
        Assert.Equal(2, await Count(w, "ConversationReadCursors"));
    }
    [Fact]
    public async Task Public_memberships_baseline_history_exclude_direct_and_allow_later_unread_with_registration_closed()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        using var closedHost = w.Host.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string,string?> { ["Nexus:AllowPublicRegistration"] = "false" })));
        using var client = closedHost.CreateClient(); await TestWorkspace.Csrf(client);
        (await client.PostAsJsonAsync("/api/auth/login",new {email="admin@example.test",password="Test-only-long-passphrase!7"})).EnsureSuccessStatusCode();
        Assert.False((await client.GetFromJsonAsync<JsonElement>("/api/auth/status")).GetProperty("registrationAvailable").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync("/api/auth/register",Human)).StatusCode);
        await w.Client.PostAsJsonAsync("/api/conversations/main/messages",new {body="Old Main",clientRequestId=Guid.NewGuid()});
        var topicResponse=await w.Client.PostAsJsonAsync("/api/conversations/topical",new {title="Existing Topic",openingMessage="Old Topic",clientRequestId=Guid.NewGuid()}); topicResponse.EnsureSuccessStatusCode();
        var topic=(await topicResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("conversation").GetProperty("id").GetString();
        var agentResponse=await w.Client.PostAsJsonAsync("/api/admin/agents",new {displayName="Private peer",tokenLabel="Test"});agentResponse.EnsureSuccessStatusCode();
        var agent=(await agentResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("agent").GetProperty("id").GetGuid();
        (await w.Client.PostAsJsonAsync("/api/conversations/direct",new {participantId=agent})).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/admin/humans",Human)).EnsureSuccessStatusCode();
        using var reader=w.Host.CreateClient();await TestWorkspace.Csrf(reader);
        (await reader.PostAsJsonAsync("/api/auth/login",new {email="human@example.test",password="Human-only-long-passphrase!8"})).EnsureSuccessStatusCode();
        var home=await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        var conversations=home.GetProperty("conversations").EnumerateArray().ToArray();Assert.Equal(2,conversations.Length);
        Assert.Contains(conversations,c=>c.GetProperty("id").GetString()==topic);Assert.All(conversations,c=>Assert.Equal(0,c.GetProperty("unreadCount").GetInt32()));
        await w.Client.PostAsJsonAsync("/api/conversations/main/messages",new {body="Later delivery",clientRequestId=Guid.NewGuid()});
        home=await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(1,home.GetProperty("conversations").EnumerateArray().Single(c=>c.GetProperty("id").GetString()=="main").GetProperty("unreadCount").GetInt32());
        Assert.Equal(5,await Count(w,"ConversationReadCursors")); // admin: Main, Topic, Direct; new human: Main, Topic
    }
    [Fact]
    public async Task Concurrent_normalized_duplicates_have_one_winner_and_no_orphans()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        var results = await Task.WhenAll(w.Client.PostAsJsonAsync("/api/admin/humans", Human), w.Client.PostAsJsonAsync("/api/admin/humans", new {email="HUMAN@example.test",displayName="Other",password="Other-human-password!8"}));
        Assert.Single(results, r=>r.StatusCode==HttpStatusCode.OK); Assert.Single(results,r=>r.StatusCode==HttpStatusCode.Conflict);
        Assert.Equal(HttpStatusCode.Conflict,(await w.Client.PostAsJsonAsync("/api/admin/humans", Human)).StatusCode);
        Assert.Equal(2,await Count(w,"Accounts")); Assert.Equal(2,await Count(w,"Participants")); Assert.Equal(1,await Count(w,"Sessions"));
    }
    [Theory]
    [InlineData("inactive",true,true)] [InlineData("active",false,true)] [InlineData("active",true,false)] [InlineData("active",false,false)]
    public async Task Both_admin_flags_and_active_human_are_required(string state,bool accountAdmin,bool participantAdmin)
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        await using var db = new NpgsqlConnection(w.Connection); await db.OpenAsync();
        await using var cmd = new NpgsqlCommand("UPDATE \"Accounts\" SET \"IsAdmin\"=@a; UPDATE \"Participants\" SET \"IsAdmin\"=@p, \"State\"=@s",db);
        cmd.Parameters.AddWithValue("a",accountAdmin);cmd.Parameters.AddWithValue("p",participantAdmin);cmd.Parameters.AddWithValue("s",state);await cmd.ExecuteNonQueryAsync();
        Assert.Equal(HttpStatusCode.Forbidden,(await w.Client.PostAsJsonAsync("/api/admin/humans",Human)).StatusCode);
        Assert.Equal(1,await Count(w,"Accounts"));
    }
    [Fact]
    public async Task Anonymous_bearer_and_missing_csrf_are_denied()
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        using var anonymous = w.Host.CreateClient(); await TestWorkspace.Csrf(anonymous);
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync("/api/admin/humans",Human)).StatusCode);
        var agentResponse = await w.Client.PostAsJsonAsync("/api/admin/agents",new {displayName="Bearer peer",tokenLabel="Test"});agentResponse.EnsureSuccessStatusCode();
        var token = (await agentResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rawToken").GetString();
        anonymous.DefaultRequestHeaders.Add("Authorization",$"Bearer {token}");
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync("/api/admin/humans",Human)).StatusCode);
        w.Client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        Assert.Equal(HttpStatusCode.BadRequest,(await w.Client.PostAsJsonAsync("/api/admin/humans",Human)).StatusCode);
    }
    [Fact]
    public async Task Setup_length_boundaries_are_unchanged()
    {
        await using var w=await TestWorkspace.Create();await w.Bootstrap();
        foreach(var length in new[]{12,128})
            Assert.Equal(HttpStatusCode.OK,(await w.Client.PostAsJsonAsync("/api/admin/humans",new {email=$"boundary{length}@example.test",displayName=new string('N',100),password=new string('p',length)})).StatusCode);
        foreach(var length in new[]{11,129})
            Assert.Equal(HttpStatusCode.BadRequest,(await w.Client.PostAsJsonAsync("/api/admin/humans",new {email="invalid@example.test",displayName="Human",password=new string('p',length)})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await w.Client.PostAsJsonAsync("/api/admin/humans",new {email="invalid@example.test",displayName=new string('N',101),password=new string('p',12)})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await w.Client.PostAsJsonAsync("/api/admin/humans",new {email=new string('e',250)+"@example.test",displayName="Human",password=new string('p',12)})).StatusCode);
        Assert.Equal(3,await Count(w,"Accounts"));Assert.Equal(1,await Count(w,"Sessions"));
    }
    [Theory]
    [InlineData("bad","Human","Human-only-long-passphrase!8")]
    [InlineData("h@example.test"," ","Human-only-long-passphrase!8")]
    [InlineData("h@example.test","Human","short")]
    [InlineData(null,"Human",null)]
    public async Task Setup_validation_is_shared(string? email,string displayName,string? password)
    {
        await using var w = await TestWorkspace.Create(); await w.Bootstrap();
        Assert.Equal(HttpStatusCode.BadRequest,(await w.Client.PostAsJsonAsync("/api/admin/humans",new {email,displayName,password})).StatusCode);
        Assert.Equal(1,await Count(w,"Accounts"));
    }
}
