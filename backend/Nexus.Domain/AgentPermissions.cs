namespace Nexus.Domain;

// Versioned closed state, not an extensible rules language. Missing/unknown versions deny.
public sealed class AgentPermissions
{
    public Guid ParticipantId { get; set; }
    public int SchemaVersion { get; set; } = 1;
    public Guid Version { get; set; } = Guid.NewGuid();
    public bool ReadPublic { get; set; }
    public bool ReadDirect { get; set; }
    public bool DraftPublic { get; set; }
    public bool DraftDirect { get; set; }
}

public sealed class AgentPermissionChange
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ActorAccountId { get; set; }
    public Guid ActorParticipantId { get; set; }
    public Guid AgentId { get; set; }
    public string Before { get; set; } = "";
    public string After { get; set; } = "";
    public DateTimeOffset CommittedAt { get; set; }
}
