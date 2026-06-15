import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  type Interaction,
  type Message,
} from "discord.js";
import { logger } from "../lib/logger";
import { handleAutomod } from "./handlers/automod";
import { handleLevelXp } from "./handlers/levels";
import { handleMemberJoin } from "./handlers/welcome";
import {
  handleOpenTicketButton,
  handleTicketSubjectModal,
  handleCloseTicketButton,
} from "./handlers/tickets";
import { handleOnDutyToggle } from "./handlers/onduty";
import { handleGiveawayEnterButton, initGiveaways } from "./handlers/giveaway";
import { handleConversationMessage } from "./handlers/conversation";
import { levelCommandData, handleLevelCommand } from "./commands/level";
import { ticketCommandData, handleTicketCommand } from "./commands/ticket";
import { automodCommandData, handleAutomodCommand } from "./commands/automod";
import { setupCommandData, handleSetupCommand } from "./commands/setup";
import { warnsCommandData, handleWarnsCommand } from "./commands/warns";
import { guideCommandData, handleGuideCommand } from "./commands/guide";
import { onDutyCommandData, handleOnDutyCommand } from "./commands/onduty";
import { rankCommandData, handleRankCommand } from "./commands/rank";
import { giveawayCommandData, handleGiveawayCommand } from "./commands/giveaway";
import { requireStaffRole } from "./utils/permissions";

const token = process.env["DISCORD_BOT_TOKEN"];
if (!token) throw new Error("DISCORD_BOT_TOKEN is required");

export const discordClient = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel, Partials.Message],
});

const commands = [
  levelCommandData,
  ticketCommandData,
  automodCommandData,
  setupCommandData,
  warnsCommandData,
  guideCommandData,
  onDutyCommandData,
  rankCommandData,
  giveawayCommandData,
];

// Commands that have their own permission checks (bypass global staff role guard)
const SELF_GUARDED_COMMANDS = new Set(["rank", "giveaway"]);

discordClient.once("ready", async (c) => {
  logger.info({ tag: c.user.tag, guilds: c.guilds.cache.size }, "Discord bot ready");

  // Register slash commands per-guild for instant availability
  const rest = new REST().setToken(token);
  const commandBody = commands.map((cmd) => cmd.toJSON());

  for (const guild of c.guilds.cache.values()) {
    try {
      await rest.put(Routes.applicationGuildCommands(c.user.id, guild.id), {
        body: commandBody,
      });
      logger.info({ guildId: guild.id, guildName: guild.name }, "Slash commands registered");
    } catch (err) {
      logger.error({ err, guildId: guild.id }, "Failed to register slash commands for guild");
    }
  }

  // Resume any active giveaway timers after restart
  await initGiveaways(c);
});

discordClient.on("guildCreate", async (guild) => {
  const rest = new REST().setToken(token);
  try {
    await rest.put(Routes.applicationGuildCommands(discordClient.user!.id, guild.id), {
      body: commands.map((cmd) => cmd.toJSON()),
    });
    logger.info({ guildId: guild.id, guildName: guild.name }, "Slash commands registered for new guild");
  } catch (err) {
    logger.error({ err, guildId: guild.id }, "Failed to register commands for new guild");
  }
});

discordClient.on("guildMemberAdd", async (member) => {
  await handleMemberJoin(member);
});

discordClient.on("messageCreate", async (message: Message) => {
  if (message.author.bot) return;
  await Promise.allSettled([
    handleAutomod(message),
    handleLevelXp(message),
    handleConversationMessage(message),
  ]);
});

discordClient.on("interactionCreate", async (interaction: Interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      // Commands with their own role checks bypass the global staff guard
      if (!SELF_GUARDED_COMMANDS.has(interaction.commandName)) {
        if (!(await requireStaffRole(interaction))) return;
      }

      switch (interaction.commandName) {
        case "level":
          await handleLevelCommand(interaction);
          break;
        case "ticket":
          await handleTicketCommand(interaction);
          break;
        case "automod":
          await handleAutomodCommand(interaction);
          break;
        case "warns":
          await handleWarnsCommand(interaction);
          break;
        case "guide":
          await handleGuideCommand(interaction);
          break;
        case "onduty":
          await handleOnDutyCommand(interaction);
          break;
        case "rank":
          await handleRankCommand(interaction);
          break;
        case "giveaway":
          await handleGiveawayCommand(interaction);
          break;
        case "setup":
          await handleSetupCommand(interaction);
          break;
      }
    } else if (interaction.isButton()) {
      if (interaction.customId === "open_ticket") {
        await handleOpenTicketButton(interaction);
      } else if (interaction.customId === "close_ticket") {
        await handleCloseTicketButton(interaction);
      } else if (interaction.customId === "on_duty_toggle") {
        await handleOnDutyToggle(interaction);
      } else if (interaction.customId.startsWith("giveaway_enter_")) {
        await handleGiveawayEnterButton(interaction);
      }
    } else if (interaction.isModalSubmit()) {
      if (interaction.customId === "ticket_subject_modal") {
        await handleTicketSubjectModal(interaction);
      }
    }
  } catch (err) {
    logger.error({ err, interaction: interaction.type }, "Unhandled interaction error");
    try {
      if ("reply" in interaction && typeof interaction.reply === "function") {
        if (!("replied" in interaction) || !(interaction as any).replied) {
          await (interaction as any).reply({
            content: "An error occurred processing your request.",
            ephemeral: true,
          });
        }
      }
    } catch {
      // ignore
    }
  }
});

export async function startBot(): Promise<void> {
  await discordClient.login(token);
}
