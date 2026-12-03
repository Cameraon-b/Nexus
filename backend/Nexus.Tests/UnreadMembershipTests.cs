using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Nexus.Infrastructure;
using Npgsql;

namespace Nexus.Tests;

public partial class UnreadTests
{
    [Fact]
    public async Task Prior_schema_upgrade_baselines_all_humans_preserves_inbox_and_roundtrips_schema_and_data()
    {
        await using var w = await TestWorkspace.Create(false);
        await using var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);
        const string prior = "20261122043002_ApprovalGovernance";
        await db.Database.MigrateAsync(prior);
        await using var conn = new NpgsqlConnection(w.Connection);
        await conn.OpenAsync();
        async Task<string> Sql(string sql)
        {
            await using var cmd = new NpgsqlCommand(sql, conn);
            return (await cmd.ExecuteScalarAsync())?.ToString() ?? "";
        }
        await Sql("""
            INSERT INTO "Participants" ("Id","Name","Kind","State","Availability","IsAdmin","Description") VALUES
            ('00000000-0000-0000-0000-000000000001','Human','human','active','available',true,''),
            ('00000000-0000-0000-0000-000000000002','Other','human','active','available',false,''),
            ('00000000-0000-0000-0000-000000000003','Agent','agent','active','unknown',false,'');
            INSERT INTO "Conversations" ("Id","Title","Kind","State","Description","CreatedAt") VALUES
            ('main','Main','main','active','',now());
            INSERT INTO "Conversations" ("Id","Title","Kind","State","Description","CreatedAt","CreatedByParticipantId","ClientRequestId") VALUES
            ('empty','Empty','topical','active','',now(),'00000000-0000-0000-0000-000000000001',gen_random_uuid());
            INSERT INTO "Memberships" SELECT c."Id", p."Id" FROM "Conversations" c CROSS JOIN "Participants" p;
            INSERT INTO "Messages" ("Id","ConversationId","AuthorId","Body","State","CreatedAt","ClientRequestId") VALUES
            ('10000000-0000-0000-0000-000000000001','main','00000000-0000-0000-0000-000000000001','First','delivered','2026-01-01',gen_random_uuid()),
            ('10000000-0000-0000-0000-000000000002','main','00000000-0000-0000-0000-000000000001','Latest same timestamp','delivered','2026-01-01',gen_random_uuid());
            INSERT INTO "InboxCursors" VALUES (gen_random_uuid(),'00000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001');
            INSERT INTO "IntegrationTokens" ("Id","ParticipantId","Label","TokenHash","State","CreatedAt") VALUES
            ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','Seed',repeat('A',64),'active','2025-01-01');
            INSERT INTO "MessageDrafts" ("Id","ConversationId","AuthorId","SubmittedTokenId","ClientRequestId","Body","State","CreatedAt") VALUES
            ('30000000-0000-0000-0000-000000000001','main','00000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',gen_random_uuid(),'Pre-upgrade draft','pending','2025-01-01');
            SELECT 'seeded';
            """);
        // Snapshot every prior public table, every column, index, constraint, trigger and function definition.
        var tables = await db.Database.SqlQueryRaw<string>("SELECT tablename AS \"Value\" FROM pg_tables WHERE schemaname='public' ORDER BY tablename").ToArrayAsync();
        // One connection cannot run parallel commands.
        async Task<string> SequentialData()
        {
            var rows = new List<string>();
            foreach (var table in tables) rows.Add(await Sql($"SELECT coalesce(jsonb_agg(j ORDER BY j::text),'[]')::text FROM (SELECT to_jsonb(r) j FROM \"{table}\" r) s"));
            return string.Join("\n", rows);
        }
        const string schemaSql = """
            SELECT jsonb_build_array(
            (SELECT jsonb_agg(to_jsonb(c) ORDER BY table_name,ordinal_position) FROM information_schema.columns c WHERE table_schema='public'),
            (SELECT jsonb_agg(indexdef ORDER BY indexname) FROM pg_indexes WHERE schemaname='public'),
            (SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint WHERE connamespace='public'::regnamespace),
            (SELECT jsonb_agg(pg_get_triggerdef(oid) ORDER BY tgname) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)),
            (SELECT jsonb_agg(pg_get_functiondef(oid) ORDER BY proname) FROM pg_proc WHERE pronamespace='public'::regnamespace))::text
            """;
        var before = await SequentialData();
        var schema = await Sql(schemaSql);
        var inbox = await Sql("SELECT jsonb_agg(to_jsonb(c))::text FROM \"InboxCursors\" c");
        await db.Database.MigrateAsync();
        var cursors = await db.ConversationReadCursors.AsNoTracking().ToArrayAsync();
        Assert.Equal(4, cursors.Length);
        Assert.All(cursors.Where(c => c.ConversationId == "main"), c => Assert.Equal(Guid.Parse("10000000-0000-0000-0000-000000000002"), c.MessageId));
        Assert.All(cursors.Where(c => c.ConversationId == "empty"), c => Assert.Null(c.MessageId));
        Assert.DoesNotContain(cursors, c => c.ParticipantId == Guid.Parse("00000000-0000-0000-0000-000000000003"));
        Assert.Equal(inbox, await Sql("SELECT jsonb_agg(to_jsonb(c))::text FROM \"InboxCursors\" c"));
        await db.Database.MigrateAsync(prior);
        Assert.Equal(before, await SequentialData());
        Assert.Equal(schema, await Sql(schemaSql));
        await db.Database.MigrateAsync();
        var human = Guid.Parse("00000000-0000-0000-0000-000000000002");
        var store = new WorkspaceStore(db);
        Assert.Equal(0, (await store.Home(human)).Conversation.UnreadCount);
        Assert.Equal(0, (await store.Home(human)).Conversations.Single(c => c.Id == "empty").UnreadCount);
        db.Messages.Add(Nexus.Domain.Message.Deliver("main", Guid.Parse("00000000-0000-0000-0000-000000000001"), "After upgrade", Guid.NewGuid()));
        await db.SaveChangesAsync();
        Assert.Equal(1, (await store.Home(human)).Conversation.UnreadCount);
        var draft = await db.MessageDrafts.SingleAsync();
        db.ApprovalDecisions.Add(draft.Resolve(Guid.Parse("00000000-0000-0000-0000-000000000001"), "approved", null, null, Guid.NewGuid()));
        await db.SaveChangesAsync();
        Assert.Equal(2, (await store.Home(human)).Conversation.UnreadCount);
        Assert.Equal(inbox, await Sql("SELECT jsonb_agg(to_jsonb(c))::text FROM \"InboxCursors\" c"));
    }

    [Fact]
    public async Task Concurrent_grant_fences_delivery_until_baseline_commits()
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        await using var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);
        var human = (await db.Participants.SingleAsync()).Id;
        await using var grant = new NpgsqlConnection(w.Connection);
        await grant.OpenAsync();
        await using var tx = await grant.BeginTransactionAsync();
        await using (var command = new NpgsqlCommand("DELETE FROM \"Memberships\" WHERE \"ConversationId\"='main'; INSERT INTO \"Memberships\" VALUES ('main',@id)", grant, tx))
        {
            command.Parameters.AddWithValue("id", human);await command.ExecuteNonQueryAsync();
        }
        await using var delivery = new NpgsqlConnection(w.Connection);
        await delivery.OpenAsync();
        await using var insert = new NpgsqlCommand("INSERT INTO \"Messages\" (\"Id\",\"ConversationId\",\"AuthorId\",\"Body\",\"State\",\"CreatedAt\",\"ClientRequestId\") VALUES (gen_random_uuid(),'main',@id,'Concurrent delivery','delivered','2020-01-01',gen_random_uuid())", delivery);
        insert.Parameters.AddWithValue("id", human);
        var pending = insert.ExecuteNonQueryAsync();
        await using var observer = new NpgsqlConnection(w.Connection);await observer.OpenAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (true)
        {
            await using var check = new NpgsqlCommand("SELECT @blocker = ANY(pg_blocking_pids(@blocked))", observer);
            check.Parameters.AddWithValue("blocker", grant.ProcessID);check.Parameters.AddWithValue("blocked", delivery.ProcessID);
            if ((bool)(await check.ExecuteScalarAsync(timeout.Token))!) break;
            Assert.False(pending.IsCompleted, "Delivery must wait for the uncommitted grant baseline.");
        }
        await tx.CommitAsync();await pending;
        var cursor = await db.ConversationReadCursors.SingleAsync();
        Assert.Null(cursor.MessageId);
        var delivered = await db.Messages.SingleAsync();
        Assert.True(delivered.CreatedAt.Year > 2020);
    }

    [Fact]
    public async Task Topic_direct_own_boundary_ties_concurrent_requests_and_access_loss()
    {
        await using var w = await TestWorkspace.Create();
        await w.Bootstrap();
        using var reader = w.Host.CreateClient();
        await TestWorkspace.Csrf(reader);
        var registered = await reader.PostAsJsonAsync("/api/auth/register", new { email = "members@example.test", displayName = "Member", password = "Reader-test-passphrase!8" });
        registered.EnsureSuccessStatusCode();
        var participant = (await registered.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("participantId").GetGuid();
        await TestWorkspace.Csrf(reader);
        var topicResponse = await w.Client.PostAsJsonAsync("/api/conversations/topical", new { title = "Unread topic", openingMessage = "Opening", clientRequestId = Guid.NewGuid() });
        topicResponse.EnsureSuccessStatusCode();
        var topic = (await topicResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("conversation").GetProperty("id").GetString()!;
        var direct = await IntegrationInboxTests.Direct(w, participant);
        var initial = await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.Equal(1, initial.GetProperty("conversations").EnumerateArray().Single(c => c.GetProperty("id").GetString() == topic).GetProperty("unreadCount").GetInt32());
        Assert.Equal(0, initial.GetProperty("conversations").EnumerateArray().Single(c => c.GetProperty("id").GetString() == direct).GetProperty("unreadCount").GetInt32());
        using var newcomer = w.Host.CreateClient();
        await TestWorkspace.Csrf(newcomer);
        (await newcomer.PostAsJsonAsync("/api/auth/register", new { email = "newcomer@example.test", displayName = "Newcomer", password = "Reader-test-passphrase!8" })).EnsureSuccessStatusCode();
        var newcomerHome = await newcomer.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.All(newcomerHome.GetProperty("conversations").EnumerateArray(), c => Assert.Equal(0, c.GetProperty("unreadCount").GetInt32()));
        Assert.DoesNotContain(newcomerHome.GetProperty("conversations").EnumerateArray(), c => c.GetProperty("id").GetString() == direct);
        await using var db = new NexusDb(new DbContextOptionsBuilder<NexusDb>().UseNpgsql(w.Connection).Options);
        foreach (var cid in new[] { topic, direct })
        {
            Assert.Single(await db.ConversationReadCursors.Where(c => c.ConversationId == cid && c.ParticipantId == participant).ToArrayAsync());
            var first = await Post(w.Client, cid);
            var second = await Post(w.Client, cid);
            // Safe disposable human rows: force an equal timestamp, and compare PostgreSQL UUID order.
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE \"Messages\" SET \"CreatedAt\" = '2030-01-01'::timestamptz WHERE \"Id\" IN ({first}, {second})");
            var ordered = await db.Messages.Where(m => m.Id == first || m.Id == second).OrderBy(m => m.Id).Select(m => m.Id).ToArrayAsync();
            var ack = await reader.PostAsJsonAsync($"/api/conversations/{cid}/read", new { messageId = ordered[0] });
            ack.EnsureSuccessStatusCode();
            Assert.Equal(1, (await ack.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("unreadCount").GetInt32());
            var own = await Post(reader, cid);
            var races = await Task.WhenAll(new[] { ordered[0], own, ordered[1], own }.Select(id => reader.PostAsJsonAsync($"/api/conversations/{cid}/read", new { messageId = id })));
            Assert.All(races, r => r.EnsureSuccessStatusCode());
            var stale = await reader.PostAsJsonAsync($"/api/conversations/{cid}/read", new { messageId = ordered[0] });
            var result = await stale.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(own, result.GetProperty("messageId").GetGuid());
            Assert.Equal(0, result.GetProperty("unreadCount").GetInt32());
        }
        await Post(w.Client, topic);
        await Post(w.Client, direct);
        var home = await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.All(home.GetProperty("conversations").EnumerateArray().Where(c => c.GetProperty("id").GetString() == topic || c.GetProperty("id").GetString() == direct), c => Assert.Equal(1, c.GetProperty("unreadCount").GetInt32()));
        var senderHome = await w.Client.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.All(senderHome.GetProperty("conversations").EnumerateArray().Where(c => c.GetProperty("id").GetString() == topic || c.GetProperty("id").GetString() == direct), c => Assert.Equal(1, c.GetProperty("unreadCount").GetInt32())); // reader's own message only
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM \"Memberships\" WHERE \"ConversationId\" = {topic} AND \"ParticipantId\" = {participant}");
        Assert.False(await db.ConversationReadCursors.AnyAsync(c => c.ConversationId == topic && c.ParticipantId == participant));
        home = await reader.GetFromJsonAsync<JsonElement>("/api/workspace/home");
        Assert.DoesNotContain(home.GetProperty("conversations").EnumerateArray(), c => c.GetProperty("id").GetString() == topic);
        var inaccessible = await reader.PostAsJsonAsync($"/api/conversations/{topic}/read", new { messageId = Guid.NewGuid() });
        var nonexistent = await reader.PostAsJsonAsync("/api/conversations/missing/read", new { messageId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.NotFound, inaccessible.StatusCode);
        Assert.Equal(await nonexistent.Content.ReadAsStringAsync(), await inaccessible.Content.ReadAsStringAsync());
    }
}
