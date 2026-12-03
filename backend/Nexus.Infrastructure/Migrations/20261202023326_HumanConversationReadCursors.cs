using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nexus.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class HumanConversationReadCursors : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddUniqueConstraint(
                name: "AK_Messages_ConversationId_Id",
                table: "Messages",
                columns: new[] { "ConversationId", "Id" });

            migrationBuilder.CreateTable(
                name: "ConversationReadCursors",
                columns: table => new
                {
                    ConversationId = table.Column<string>(type: "character varying(40)", nullable: false),
                    ParticipantId = table.Column<Guid>(type: "uuid", nullable: false),
                    MessageId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ConversationReadCursors", x => new { x.ConversationId, x.ParticipantId });
                    table.ForeignKey(
                        name: "FK_ConversationReadCursors_Memberships_ConversationId_Particip~",
                        columns: x => new { x.ConversationId, x.ParticipantId },
                        principalTable: "Memberships",
                        principalColumns: new[] { "ConversationId", "ParticipantId" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ConversationReadCursors_Messages_ConversationId_MessageId",
                        columns: x => new { x.ConversationId, x.MessageId },
                        principalTable: "Messages",
                        principalColumns: new[] { "ConversationId", "Id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ConversationReadCursors_ConversationId_MessageId",
                table: "ConversationReadCursors",
                columns: new[] { "ConversationId", "MessageId" });

            // A single transactional grant-time baseline covers every membership writer,
            // including bootstrap, registration, topics and human-involved directs.
            migrationBuilder.Sql("""
                INSERT INTO "ConversationReadCursors" ("ConversationId", "ParticipantId", "MessageId")
                SELECT m."ConversationId", m."ParticipantId", (
                    SELECT "Id" FROM "Messages" WHERE "ConversationId" = m."ConversationId" AND "State" = 'delivered'
                    ORDER BY "CreatedAt" DESC, "Id" DESC LIMIT 1)
                FROM "Memberships" m JOIN "Participants" p ON p."Id" = m."ParticipantId" WHERE p."Kind" = 'human';

                CREATE FUNCTION nexus_baseline_human_read() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    PERFORM pg_advisory_xact_lock(hashtextextended('human-read-delivery:' || NEW."ConversationId", 0));
                    IF EXISTS (SELECT 1 FROM "Participants" WHERE "Id" = NEW."ParticipantId" AND "Kind" = 'human') THEN
                        INSERT INTO "ConversationReadCursors" ("ConversationId", "ParticipantId", "MessageId")
                        VALUES (NEW."ConversationId", NEW."ParticipantId", (
                            SELECT "Id" FROM "Messages" WHERE "ConversationId" = NEW."ConversationId" AND "State" = 'delivered'
                            ORDER BY "CreatedAt" DESC, "Id" DESC LIMIT 1)) ON CONFLICT DO NOTHING;
                    END IF;
                    RETURN NEW;
                END $$;
                CREATE TRIGGER membership_human_read_baseline AFTER INSERT ON "Memberships"
                    FOR EACH ROW EXECUTE FUNCTION nexus_baseline_human_read();

                CREATE FUNCTION nexus_order_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    PERFORM pg_advisory_xact_lock(hashtextextended('human-read-delivery:' || NEW."ConversationId", 0));
                    SELECT GREATEST(clock_timestamp(), COALESCE(MAX("CreatedAt") + interval '1 microsecond', clock_timestamp()))
                        INTO NEW."CreatedAt" FROM "Messages" WHERE "ConversationId" = NEW."ConversationId";
                    RETURN NEW;
                END $$;
                CREATE TRIGGER message_delivery_order BEFORE INSERT ON "Messages"
                    FOR EACH ROW EXECUTE FUNCTION nexus_order_delivery();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER message_delivery_order ON "Messages";
                DROP FUNCTION nexus_order_delivery();
                DROP TRIGGER membership_human_read_baseline ON "Memberships";
                DROP FUNCTION nexus_baseline_human_read();
                """);
            migrationBuilder.DropTable(
                name: "ConversationReadCursors");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_Messages_ConversationId_Id",
                table: "Messages");
        }
    }
}
