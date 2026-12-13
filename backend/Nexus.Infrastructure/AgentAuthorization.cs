using Microsoft.EntityFrameworkCore;
using Nexus.Domain;

namespace Nexus.Infrastructure;

// Identity is supplied only by bearer resolution or the durable draft author on approval.
// Every action intersects existing resource eligibility; permission never grants membership.
internal static class AgentAuthorization
{
    internal const string ReadPublic = "agent.read-public";
    internal const string ReadDirect = "agent.read-direct";
    internal const string DraftPublic = "agent.draft-public";
    internal const string DraftDirect = "agent.draft-direct";

    internal static IQueryable<Conversation> Resources(NexusDb db, Guid agentId, AgentPermissions? policy, string publicAction, string directAction)
    {
        var valid = policy is { SchemaVersion: 1 } && policy.Version != Guid.Empty && policy.ParticipantId == agentId;
        var publicAllowed = valid && publicAction switch { ReadPublic => policy!.ReadPublic, DraftPublic => policy!.DraftPublic, _ => false };
        var directAllowed = valid && directAction switch { ReadDirect => policy!.ReadDirect, DraftDirect => policy!.DraftDirect, _ => false };
        return ConversationAccess.For(db, agentId).Where(c =>
            db.Participants.Any(p => p.Id == agentId && p.Kind == "agent" && p.State == "active")
            && (c.Kind == "direct" ? directAllowed : publicAllowed));
    }

    internal static Task<AgentPermissions?> Policy(NexusDb db, Guid agentId) =>
        db.AgentPermissions.AsNoTracking().SingleOrDefaultAsync(p => p.ParticipantId == agentId);
}
