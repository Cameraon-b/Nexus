using Nexus.Domain;

namespace Nexus.Application;

public sealed record ProposeDraftRequest(string ConversationId, string? Body, Guid ClientRequestId, Guid? SourceMessageId);
public sealed record DraftMetadata(Guid Id, Guid ClientRequestId, string State, DateTimeOffset CreatedAt, DateTimeOffset? ResolvedAt = null, Guid? DeliveredMessageId = null)
{
    public static DraftMetadata From(MessageDraft draft, Guid? deliveredMessageId = null) => new(draft.Id, draft.ClientRequestId, draft.State, draft.CreatedAt, draft.ResolvedAt, deliveredMessageId);
}
public sealed record IntegrationInboxPage(MessageDto[] Messages, string? NextCursor);
public sealed record CreateAgentRequest(string? DisplayName, string? Description, string? TokenLabel);
public sealed record IntegrationTokenDto(Guid Id, string Label, string State, DateTimeOffset CreatedAt, DateTimeOffset? LastUsedAt, DateTimeOffset? RevokedAt)
{
    public static IntegrationTokenDto From(IntegrationToken token) => new(token.Id, token.Label, token.State, token.CreatedAt, token.LastUsedAt, token.RevokedAt);
}
public sealed record CreateAgentResponse(Participant Agent, IntegrationTokenDto Token, string RawToken);
public sealed record AgentSummary(Participant Agent, IntegrationTokenDto[] Tokens, int PendingCount, AgentPermissionDto? Permissions);
public sealed record IntegrationIdentity(Guid Id, string Name, string Description, string Kind, string State);
public sealed record AgentPermissionDto(Guid Version, bool ReadPublic, bool ReadDirect, bool DraftPublic, bool DraftDirect)
{
    public static AgentPermissionDto? From(AgentPermissions? p) => p is { SchemaVersion: 1 } && p.Version != Guid.Empty
        ? new(p.Version, p.ReadPublic, p.ReadDirect, p.DraftPublic, p.DraftDirect) : null;
}
[System.Text.Json.Serialization.JsonUnmappedMemberHandling(System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow)]
public sealed record SaveAgentPermissionsRequest(
    [property: System.Text.Json.Serialization.JsonRequired] Guid ExpectedVersion,
    [property: System.Text.Json.Serialization.JsonRequired] bool ReadPublic,
    [property: System.Text.Json.Serialization.JsonRequired] bool ReadDirect,
    [property: System.Text.Json.Serialization.JsonRequired] bool DraftPublic,
    [property: System.Text.Json.Serialization.JsonRequired] bool DraftDirect);
public sealed record IssueIntegrationTokenRequest(string? Label, Guid? ExpectedTokenId);
public sealed record IssueIntegrationTokenResponse(IntegrationTokenDto Token, string RawToken);
