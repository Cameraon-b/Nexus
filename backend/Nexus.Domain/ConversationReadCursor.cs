namespace Nexus.Domain;

// Human read state only; integration InboxCursor is deliberately independent.
public sealed class ConversationReadCursor
{
    public string ConversationId { get; set; } = "main";
    public Guid ParticipantId { get; set; }
    public Guid? MessageId { get; set; }
}
