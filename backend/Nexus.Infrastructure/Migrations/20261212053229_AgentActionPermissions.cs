using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nexus.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AgentActionPermissions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "AgentPermissionChanges",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ActorAccountId = table.Column<Guid>(type: "uuid", nullable: false),
                    ActorParticipantId = table.Column<Guid>(type: "uuid", nullable: false),
                    AgentId = table.Column<Guid>(type: "uuid", nullable: false),
                    Before = table.Column<string>(type: "jsonb", nullable: false),
                    After = table.Column<string>(type: "jsonb", nullable: false),
                    CommittedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false, defaultValueSql: "clock_timestamp()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AgentPermissionChanges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_AgentPermissionChanges_Accounts_ActorAccountId",
                        column: x => x.ActorAccountId,
                        principalTable: "Accounts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_AgentPermissionChanges_Participants_ActorParticipantId",
                        column: x => x.ActorParticipantId,
                        principalTable: "Participants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_AgentPermissionChanges_Participants_AgentId",
                        column: x => x.AgentId,
                        principalTable: "Participants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "AgentPermissions",
                columns: table => new
                {
                    ParticipantId = table.Column<Guid>(type: "uuid", nullable: false),
                    SchemaVersion = table.Column<int>(type: "integer", nullable: false),
                    Version = table.Column<Guid>(type: "uuid", nullable: false),
                    ReadPublic = table.Column<bool>(type: "boolean", nullable: false),
                    ReadDirect = table.Column<bool>(type: "boolean", nullable: false),
                    DraftPublic = table.Column<bool>(type: "boolean", nullable: false),
                    DraftDirect = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AgentPermissions", x => x.ParticipantId);
                    table.CheckConstraint("CK_AgentPermissions_Version", "\"SchemaVersion\" = 1 AND \"Version\" <> '00000000-0000-0000-0000-000000000000'::uuid");
                    table.ForeignKey(
                        name: "FK_AgentPermissions_Participants_ParticipantId",
                        column: x => x.ParticipantId,
                        principalTable: "Participants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            // Preserve the pre-Sprint-12 effective connector baseline, including inactive agents.
            // No identity, token, draft, membership or conversation row is changed.
            migrationBuilder.Sql("""
                INSERT INTO "AgentPermissions" ("ParticipantId","SchemaVersion","Version","ReadPublic","ReadDirect","DraftPublic","DraftDirect")
                SELECT "Id",1,gen_random_uuid(),true,true,true,true FROM "Participants" WHERE "Kind"='agent';
                CREATE FUNCTION nexus_permission_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'Permission change records are immutable'; END $$;
                CREATE TRIGGER permission_audit_immutable BEFORE UPDATE OR DELETE ON "AgentPermissionChanges"
                FOR EACH ROW EXECUTE FUNCTION nexus_permission_audit_immutable();
                """);

            migrationBuilder.CreateIndex(
                name: "IX_AgentPermissionChanges_ActorAccountId",
                table: "AgentPermissionChanges",
                column: "ActorAccountId");

            migrationBuilder.CreateIndex(
                name: "IX_AgentPermissionChanges_ActorParticipantId",
                table: "AgentPermissionChanges",
                column: "ActorParticipantId");

            migrationBuilder.CreateIndex(
                name: "IX_AgentPermissionChanges_AgentId",
                table: "AgentPermissionChanges",
                column: "AgentId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Downgrade intentionally loses only permission settings and their dedicated audit.
            migrationBuilder.DropTable(
                name: "AgentPermissionChanges");
            migrationBuilder.Sql("DROP FUNCTION nexus_permission_audit_immutable();");

            migrationBuilder.DropTable(
                name: "AgentPermissions");
        }
    }
}
