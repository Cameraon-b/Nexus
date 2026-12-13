using Microsoft.EntityFrameworkCore;
using Nexus.Infrastructure;
using Npgsql;

namespace Nexus.Tests;

public class AgentPermissionMigrationTests
{
    [Fact]
    public async Task Upgrade_preserves_existing_agents_tokens_drafts_and_down_only_loses_policy_and_audit()
    {
        await using var w = await TestWorkspace.Create(false);
        await using var db = AgentPermissionTests.Db(w);
        const string previous = "20261202023326_HumanConversationReadCursors";
        await db.Database.MigrateAsync(previous);
        await using var connection = new NpgsqlConnection(w.Connection); await connection.OpenAsync();
        await using (var seed = new NpgsqlCommand("""
            INSERT INTO "Participants" ("Id","Name","Description","Kind","State","Availability","IsAdmin") VALUES
            ('10000000-0000-0000-0000-000000000001','Existing','','agent','active','unknown',false),
            ('10000000-0000-0000-0000-000000000002','Inactive','','agent','inactive','offline',false);
            INSERT INTO "IntegrationTokens" ("Id","ParticipantId","Label","TokenHash","State","CreatedAt","RevokedAt") VALUES
            ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Existing',repeat('A',64),'active',now(),null),
            ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','Revoked',repeat('B',64),'revoked',now(),now());
            INSERT INTO "Conversations" ("Id","Title","Kind","State","Description","CreatedAt") VALUES ('main','Main','main','active','',now());
            INSERT INTO "Memberships" VALUES ('main','10000000-0000-0000-0000-000000000001');
            INSERT INTO "MessageDrafts" ("Id","ConversationId","AuthorId","SubmittedTokenId","Body","ClientRequestId","State","CreatedAt") VALUES
            (gen_random_uuid(),'main','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Preserved proposal',gen_random_uuid(),'pending',now());
            """, connection)) await seed.ExecuteNonQueryAsync();
        var before = await Snapshot(connection);
        await db.Database.MigrateAsync();
        Assert.Equal(before, await Snapshot(connection));
        var policies = await db.AgentPermissions.AsNoTracking().ToArrayAsync(); Assert.Equal(2, policies.Length);
        Assert.All(policies, p => { Assert.True(p.ReadPublic && p.ReadDirect && p.DraftPublic && p.DraftDirect); Assert.Equal(1, p.SchemaVersion); Assert.NotEqual(Guid.Empty, p.Version); });
        var created = await new AgentStore(db).Create(new("New restricted", "", "New"));
        var policy = await db.AgentPermissions.SingleAsync(p => p.ParticipantId == created.Agent.Id);
        Assert.False(policy.ReadPublic || policy.ReadDirect || policy.DraftPublic || policy.DraftDirect);
        Assert.True(await db.Memberships.AnyAsync(m => m.ParticipantId == created.Agent.Id && m.ConversationId == "main"));
        var upgraded = await Snapshot(connection);
        db.ChangeTracker.Clear(); await db.Database.MigrateAsync(previous);
        Assert.Equal(upgraded, await Snapshot(connection));
        await using var check = new NpgsqlCommand("SELECT to_regclass('\"AgentPermissions\"') IS NULL AND to_regclass('\"AgentPermissionChanges\"') IS NULL", connection);
        Assert.True((bool)(await check.ExecuteScalarAsync())!);
    }
    private static async Task<string> Snapshot(NpgsqlConnection c)
    {
        // Exact JSON snapshots of existing records, not just aggregate counts.
        await using var command = new NpgsqlCommand("""
            SELECT (SELECT jsonb_agg(to_jsonb(p) ORDER BY "Id")::text FROM "Participants" p) ||
            (SELECT jsonb_agg(to_jsonb(t) ORDER BY "Id")::text FROM "IntegrationTokens" t) ||
            (SELECT jsonb_agg(to_jsonb(d) ORDER BY "Id")::text FROM "MessageDrafts" d) ||
            (SELECT jsonb_agg(to_jsonb(m) ORDER BY "ConversationId","ParticipantId")::text FROM "Memberships" m)
            """, c);
        return (string)(await command.ExecuteScalarAsync())!;
    }
}
