using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Nexus.Application;
using Nexus.Domain;

namespace Nexus.Infrastructure;

public sealed class AgentStore(NexusDb db)
{
    public async Task RequireAdmin(Guid? accountId)
    {
        if (accountId is null) throw new RuleViolation(401, "Authentication required.");
        if (!await (from a in db.Accounts
                    join p in db.Participants on a.ParticipantId equals p.Id
                    where a.Id == accountId && a.IsAdmin && p.IsAdmin && p.Kind == "human" && p.State == "active"
                    select a.Id).AnyAsync())
            throw new RuleViolation(403, "Active human administrator required.");
    }

    public async Task<CreateAgentResponse> Create(CreateAgentRequest request)
    {
        var name = request.DisplayName?.Trim();
        var description = request.Description?.Trim() ?? "";
        var label = request.TokenLabel?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 100)
            throw new RuleViolation(400, "Display name must be between 1 and 100 characters.");
        if (description.Length > 160)
            throw new RuleViolation(400, "Description must be at most 160 characters.");
        if (string.IsNullOrEmpty(label) || label.Length > 100)
            throw new RuleViolation(400, "Token label must be between 1 and 100 characters.");

        await using var transaction = await db.Database.BeginTransactionAsync();
        // Shares the public-membership lock with registration and Topic creation.
        // No setup, direct-pair, participant-row or author/request lock is acquired.
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(7843951002)");
        var agent = new Participant { Id = Guid.NewGuid(), Name = name, Description = description, Kind = "agent", Availability = "unknown" };
        var raw = "nexus_int_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var token = new IntegrationToken { ParticipantId = agent.Id, Label = label, TokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))) };
        db.Participants.Add(agent);
        db.AgentPermissions.Add(new AgentPermissions { ParticipantId = agent.Id });
        db.IntegrationTokens.Add(token);
        var publicIds = await db.Conversations.Where(c => c.State == "active" && (c.Kind == "main" || c.Kind == "topical")).Select(c => c.Id).ToArrayAsync();
        db.Memberships.AddRange(publicIds.Select(id => new Membership { ConversationId = id, ParticipantId = agent.Id }));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return new(agent, IntegrationTokenDto.From(token), raw);
    }

    public async Task<AgentSummary[]> List()
    {
        var agents = await db.Participants.AsNoTracking().Where(p => p.Kind == "agent").OrderBy(p => p.Name).ThenBy(p => p.Id).ToArrayAsync();
        var tokens = await db.IntegrationTokens.AsNoTracking().OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToArrayAsync();
        var counts = await db.MessageDrafts.AsNoTracking().Where(d => d.State == "pending").GroupBy(d => d.AuthorId).Select(g => new { Id = g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Id, g => g.Count);
        var policies = await db.AgentPermissions.AsNoTracking().ToDictionaryAsync(p => p.ParticipantId);
        return agents.Select(a => new AgentSummary(a, tokens.Where(t => t.ParticipantId == a.Id).Select(IntegrationTokenDto.From).ToArray(), counts.GetValueOrDefault(a.Id), AgentPermissionDto.From(policies.GetValueOrDefault(a.Id)))).ToArray();
    }

    public async Task<AgentPermissionDto> SavePermissions(Guid accountId, Guid actorId, Guid agentId, SaveAgentPermissionsRequest request)
    {
        if (request.ExpectedVersion == Guid.Empty) throw new RuleViolation(400, "A current permission version is required.");
        await using var transaction = await db.Database.BeginTransactionAsync();
        // Fence first: a waiting save must not hold actor SHARE while a connector
        // needs agent UPDATE and Direct holds agent UPDATE waiting for actor UPDATE.
        await IntegrationStore.AcquireAgentLock(db, agentId);
        await db.Accounts.FromSqlInterpolated($"SELECT * FROM \"Accounts\" WHERE \"Id\" = {accountId} FOR SHARE").AsNoTracking().ToArrayAsync();
        // Lock ALL audit FK participants before policy UPDATE, in PostgreSQL UUID
        // order like Direct/approval. Otherwise audit's later agent KEY SHARE can
        // invert Direct's participant locks. Account -> participants -> policy also
        // matches approval; never acquire its author/request or draft locks here.
        var ids = new[] { actorId, agentId }.Distinct().ToArray();
        await db.Participants.FromSqlInterpolated($"SELECT * FROM \"Participants\" WHERE \"Id\" = ANY({ids}) ORDER BY \"Id\" FOR SHARE").AsNoTracking().ToArrayAsync();
        await RequireAdmin(accountId);
        if (!await db.Accounts.AnyAsync(a => a.Id == accountId && a.ParticipantId == actorId))
            throw new RuleViolation(403, "Active human administrator required.");
        if (!await db.Participants.AnyAsync(p => p.Id == agentId && p.Kind == "agent"))
            throw new RuleViolation(404, "Agent not found.");
        var policy = (await db.AgentPermissions.FromSqlInterpolated($"SELECT * FROM \"AgentPermissions\" WHERE \"ParticipantId\" = {agentId} FOR UPDATE").ToArrayAsync()).SingleOrDefault();
        if (AgentPermissionDto.From(policy) is not { } before || before.Version != request.ExpectedVersion)
            throw new RuleViolation(409, "Permission state changed or is unavailable. Refresh before saving.");
        policy!.ReadPublic = request.ReadPublic;
        policy.ReadDirect = request.ReadDirect;
        policy.DraftPublic = request.DraftPublic;
        policy.DraftDirect = request.DraftDirect;
        policy.Version = Guid.NewGuid();
        var after = AgentPermissionDto.From(policy)!;
        db.AgentPermissionChanges.Add(new AgentPermissionChange
        {
            ActorAccountId = accountId, ActorParticipantId = actorId, AgentId = agentId,
            Before = System.Text.Json.JsonSerializer.Serialize(before), After = System.Text.Json.JsonSerializer.Serialize(after)
        });
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return after;
    }

    public async Task<IssueIntegrationTokenResponse> Replace(Guid participantId, IssueIntegrationTokenRequest request)
    {
        var label = request.Label?.Trim();
        if (string.IsNullOrEmpty(label) || label.Length > 100)
            throw new RuleViolation(400, "Token label must be between 1 and 100 characters.");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await IntegrationStore.AcquireAgentLock(db, participantId);
        if (!await db.Participants.AnyAsync(p => p.Id == participantId && p.Kind == "agent" && p.State == "active"))
            throw new RuleViolation(404, "Agent not found.");
        var active = await db.IntegrationTokens.SingleOrDefaultAsync(t => t.ParticipantId == participantId && t.State == "active");
        if (active?.Id != request.ExpectedTokenId)
            throw new RuleViolation(409, "Token state changed. Refresh before replacing.");
        if (active is not null)
        {
            active.State = "revoked";
            active.RevokedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
        }
        var raw = "nexus_int_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var token = new IntegrationToken { ParticipantId = participantId, Label = label, TokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))) };
        db.IntegrationTokens.Add(token);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return new(IntegrationTokenDto.From(token), raw);
    }

    public async Task Revoke(Guid tokenId)
    {
        var participantId = await db.IntegrationTokens.Where(t => t.Id == tokenId).Select(t => (Guid?)t.ParticipantId).SingleOrDefaultAsync();
        if (participantId is null) throw new RuleViolation(404, "Token not found.");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await IntegrationStore.AcquireAgentLock(db, participantId.Value);
        await db.IntegrationTokens.Where(t => t.Id == tokenId && t.State == "active")
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.State, "revoked").SetProperty(t => t.RevokedAt, DateTimeOffset.UtcNow));
        await transaction.CommitAsync();
    }

    public async Task<IntegrationTokenDto[]> Tokens(Guid participantId)
    {
        if (!await db.Participants.AnyAsync(p => p.Id == participantId && p.Kind == "agent"))
            throw new RuleViolation(404, "Agent not found.");
        return (await db.IntegrationTokens.AsNoTracking().Where(t => t.ParticipantId == participantId).OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToArrayAsync()).Select(IntegrationTokenDto.From).ToArray();
    }
}
