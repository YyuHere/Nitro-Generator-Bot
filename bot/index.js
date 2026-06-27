const { Client, GatewayIntentBits, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const https = require("https");
const http  = require("http");
const fs    = require("fs");
const path  = require("path");

// ── Config ────────────────────────────────────────────────────────────────────
let token, prefix;
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
  token  = process.env.DISCORD_TOKEN || cfg.token;
  prefix = process.env.PREFIX        || cfg.prefix || "+";
} catch {
  token  = process.env.DISCORD_TOKEN;
  prefix = process.env.PREFIX || "+";
}
if (!token || token === "YOUR_BOT_TOKEN_HERE") {
  console.error("ERROR: No bot token found. Set DISCORD_TOKEN or update config.json");
  process.exit(1);
}

// ── Client ────────────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function fetchBuf(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location)
        return fetchBuf(res.headers.location).then(resolve).catch(reject);
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end",  ()  => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
}

async function tryLoadAvatar(url, size = 128) {
  for (const suffix of [`?size=${size}`, ""]) {
    try {
      const buf = await fetchBuf(url + suffix);
      return await loadImage(buf);
    } catch { /* try next */ }
  }
  return null;
}

function clipCircle(ctx, img, x, y, size) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, x, y, size, size);
  ctx.restore();
}

/** Filled circle with a single letter — fallback when avatar fails to load */
function letterAvatar(ctx, letter, x, y, size, bg = "#5865f2") {
  ctx.save();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${Math.round(size * 0.45)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(letter.toUpperCase(), x + size / 2, y + size / 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.restore();
}

/** Draw a "BOT" badge next to a username */
function drawBotBadge(ctx, x, y) {
  const W = 28, H = 15, R = 3;
  ctx.fillStyle = "#5865f2";
  ctx.beginPath();
  ctx.moveTo(x + R, y);
  ctx.lineTo(x + W - R, y);
  ctx.quadraticCurveTo(x + W, y, x + W, y + R);
  ctx.lineTo(x + W, y + H - R);
  ctx.quadraticCurveTo(x + W, y + H, x + W - R, y + H);
  ctx.lineTo(x + R, y + H);
  ctx.quadraticCurveTo(x, y + H, x, y + H - R);
  ctx.lineTo(x, y + R);
  ctx.quadraticCurveTo(x, y, x + R, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("BOT", x + W / 2, y + H / 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  return W + 6; // consumed width (badge + gap)
}

function getTimestamp() {
  const d = new Date();
  let h = d.getHours();
  const m   = String(d.getMinutes()).padStart(2, "0");
  const ap  = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `Today at ${h}:${m} ${ap}`;
}

// ── Layout constants ──────────────────────────────────────────────────────────
const CW     = 800;          // canvas width
const PAD_L  = 16;           // left margin (avatar start)
const AV_W   = 40;           // avatar diameter (top/bottom rows)
const AV_BOT = 38;           // avatar diameter for bot row
const TEXT_X = PAD_L + AV_W + 8;   // text column x = 64
const DISCORD_BG  = "#313338";
const DISCORD_BG2 = "#2b2d31";      // slightly darker for embed area
const TEXT_PRIMARY   = "#dbdee1";
const TEXT_SECONDARY = "#80848e";
const TEXT_MENTION   = "#c9cdfb";

// ── Image generation ──────────────────────────────────────────────────────────
const NITRO_BOX = path.join(__dirname, "assets", "nitro_box.png");

async function generateNitroImage(message, targetUser, customText, isBoost) {
  // ── Pre-load assets ───────────────────────────────────────────────────────
  const nitroBoxImg = await loadImage(NITRO_BOX);

  // Scale nitro box to fill the text column width (TEXT_X → CW-16)
  const embedW = CW - TEXT_X - 16;                                    // 720
  const embedH = Math.round(embedW * nitroBoxImg.height / nitroBoxImg.width);

  const senderAvatarUrl = message.author.displayAvatarURL({
    extension: "png", size: 128, forceStatic: true,
  });
  const [senderImg, targetImg] = await Promise.all([
    tryLoadAvatar(senderAvatarUrl, 128),
    tryLoadAvatar(targetUser.avatarUrl, 128),
  ]);

  const senderName  = message.member?.displayName || message.author.username;
  const senderColor = message.member?.displayHexColor;
  const nameColor   = senderColor && senderColor !== "#000000" ? senderColor : "#ffffff";
  const cmdStr      = `${prefix}${isBoost ? "boost" : "classic"} ${targetUser.username} ${customText}`.trim();
  const ts          = getTimestamp();

  // ── Explicit, non-overlapping grid ───────────────────────────────────────
  //
  //  All measurements in pixels. "Name baseline" = y-coord passed to fillText.
  //  Discord uses ~20px line-height for 14px text, ~16px for 11px text.
  //
  //  ┌─ MESSAGE 1 (sender) ──────────────────────────  y = 16 … 64  ─────┐
  //  │  avatar     x=16  y=16  ⌀40                                       │
  //  │  name base  x=64  y=31  (14px bold)  ← top of text ≈ y=17         │
  //  │  timestamp  x=64+w+8  y=30  (11px)                                │
  //  │  cmd text   x=64  y=52  (14px)       ← one line-height below name │
  //  └───────────────────────────────────────────────────────────────────┘
  //  divider  y=68  h=1
  //  ┌─ MESSAGE 2 (Nitro Manager bot) ───────────────  y = 78 … ─────────┐
  //  │  avatar     x=16  y=78  ⌀40                                       │
  //  │  "Nitro Manager" base  x=64  y=93  (14px bold)                    │
  //  │  BOT badge  x=64+nameW+6  badge-top=81                            │
  //  │  timestamp  x=after badge  y=92  (11px)                           │
  //  │  @mention   x=64  y=113  (14px)                                   │
  //  │  embed      x=64  y=122  w=720  h=embedH                          │
  //  └───────────────────────────────────────────────────────────────────┘
  //  ┌─ MESSAGE 3 (target user) ──────────────────────  y=122+embedH+16  ┐
  //  │  avatar     x=16  y=ROW3_AV                                       │
  //  │  name base  x=64  y=ROW3_AV+15                                    │
  //  │  msg text   x=64  y=ROW3_AV+35                                    │
  //  └───────────────────────────────────────────────────────────────────┘

  // Fixed y anchors
  const M1_AV_Y   = 16;          // avatar top, message 1
  const M1_NAME_Y = 31;          // name baseline, message 1
  const M1_CMD_Y  = 52;          // command text baseline
  const DIV_Y     = 68;          // red divider
  const M2_AV_Y   = 78;          // avatar top, message 2 (bot)
  const M2_NAME_Y = 93;          // bot name baseline
  const M2_BADGE_TOP = 81;       // top of BOT badge (visually centred with name)
  const M2_TS_Y   = 92;          // bot timestamp baseline
  const M2_MENT_Y = 113;         // @mention baseline
  const EMBED_Y   = 122;         // nitro box top
  const EMBED_BOT = EMBED_Y + embedH;
  const M3_AV_Y   = EMBED_BOT + 16;   // avatar top, message 3
  const M3_NAME_Y = M3_AV_Y + 15;     // name baseline
  const M3_TS_Y   = M3_NAME_Y - 1;
  const M3_MSG_Y  = M3_AV_Y + 35;     // message text baseline

  const CH = M3_MSG_Y + 22;           // canvas height

  // ── Build canvas ──────────────────────────────────────────────────────────
  const canvas = createCanvas(CW, CH);
  const ctx    = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.fillStyle = DISCORD_BG;
  ctx.fillRect(0, 0, CW, CH);

  // ════════ MESSAGE 1 – Sender ══════════════════════════════════════════════
  if (senderImg) {
    clipCircle(ctx, senderImg, PAD_L, M1_AV_Y, AV_W);
  } else {
    letterAvatar(ctx, senderName[0], PAD_L, M1_AV_Y, AV_W);
  }

  // Name
  ctx.font      = "bold 14px sans-serif";
  ctx.fillStyle = nameColor;
  ctx.fillText(senderName, TEXT_X, M1_NAME_Y);

  // Timestamp (same line as name)
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = TEXT_SECONDARY;
  const snW = ctx.measureText(senderName).width;
  ctx.fillText(ts, TEXT_X + snW + 8, M1_NAME_Y - 1);

  // Command text (one line below name)
  ctx.font      = "14px sans-serif";
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.fillText(cmdStr, TEXT_X, M1_CMD_Y);

  // ════════ DIVIDER ══════════════════════════════════════════════════════════
  ctx.fillStyle = "#da373c";
  ctx.fillRect(0, DIV_Y, CW, 1);

  // "NEW" pill on the right of the divider
  ctx.font = "bold 10px sans-serif";
  const newLabel = "NEW";
  const nlW      = ctx.measureText(newLabel).width;
  ctx.fillStyle  = DISCORD_BG;
  ctx.fillRect(CW - nlW - 24, DIV_Y - 7, nlW + 18, 14);
  ctx.fillStyle  = "#da373c";
  ctx.textAlign  = "center";
  ctx.fillText(newLabel, CW - nlW / 2 - 15, DIV_Y + 5);
  ctx.textAlign  = "left";

  // ════════ MESSAGE 2 – Nitro Manager bot ══════════════════════════════════
  letterAvatar(ctx, "N", PAD_L, M2_AV_Y, AV_BOT, "#5865f2");

  // Bot name
  ctx.font      = "bold 14px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("Nitro Manager", TEXT_X, M2_NAME_Y);
  const nmW = ctx.measureText("Nitro Manager").width;

  // BOT badge (vertically centred with the bot name text)
  const badgeX = TEXT_X + nmW + 6;
  drawBotBadge(ctx, badgeX, M2_BADGE_TOP);
  const badgeConsumed = 28 + 6; // badge width + gap after it

  // Bot timestamp (same baseline as bot name, after badge)
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.fillText(ts, badgeX + badgeConsumed, M2_TS_Y);

  // @mention (one line below bot name)
  ctx.font      = "14px sans-serif";
  ctx.fillStyle = TEXT_MENTION;
  ctx.fillText(`@${senderName}`, TEXT_X, M2_MENT_Y);

  // ════════ NITRO BOX EMBED ═════════════════════════════════════════════════
  ctx.drawImage(nitroBoxImg, TEXT_X, EMBED_Y, embedW, embedH);

  // ════════ MESSAGE 3 – Target user ════════════════════════════════════════
  if (targetImg) {
    clipCircle(ctx, targetImg, PAD_L, M3_AV_Y, AV_W);
  } else {
    letterAvatar(ctx, targetUser.username[0], PAD_L, M3_AV_Y, AV_W, "#ed4245");
  }

  // Target name
  ctx.font      = "bold 14px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(targetUser.username, TEXT_X, M3_NAME_Y);

  // Target timestamp (same line)
  const tunW = ctx.measureText(targetUser.username).width;
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.fillText(ts, TEXT_X + tunW + 8, M3_TS_Y);

  // Target message text
  ctx.font      = "14px sans-serif";
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.fillText(customText || "", TEXT_X, M3_MSG_Y);

  return canvas.toBuffer("image/png");
}

// ── User resolution ───────────────────────────────────────────────────────────
async function resolveUser(message, arg) {
  if (!arg) return null;

  const mentionId = arg.match(/^<@!?(\d+)>$/)?.[1];
  if (mentionId) {
    try {
      const m = await message.guild.members.fetch(mentionId);
      return {
        username:  m.displayName,
        avatarUrl: m.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
      };
    } catch { return null; }
  }

  try {
    await message.guild.members.fetch();
    const m = message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase()    === arg.toLowerCase() ||
        m.displayName.toLowerCase()      === arg.toLowerCase() ||
        (m.user.tag ?? "").toLowerCase() === arg.toLowerCase()
    );
    if (m) return {
      username:  m.displayName,
      avatarUrl: m.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
    };
  } catch { /* fall through */ }

  return {
    username:  arg,
    avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Math.abs(arg.charCodeAt(0) % 6)}.png`,
  };
}

// ── Events ────────────────────────────────────────────────────────────────────
client.once("clientReady", () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Prefix: ${prefix}`);
  console.log(`Commands: ${prefix}boost [user] [text]  |  ${prefix}classic [user] [text]`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot)                  return;
  if (!message.content.startsWith(prefix)) return;

  const body    = message.content.slice(prefix.length).trim();
  const space   = body.indexOf(" ");
  const command = (space === -1 ? body : body.slice(0, space)).toLowerCase();
  const args    = space === -1 ? "" : body.slice(space + 1).trim();

  if (command !== "boost" && command !== "classic") return;

  const isBoost    = command === "boost";
  const parts      = args.split(" ");
  const userArg    = parts[0] || "";
  const customText = parts.slice(1).join(" ").trim();

  if (!userArg) {
    return message.reply(`Usage: \`${prefix}${command} [username or @mention] [text]\``);
  }

  try {
    await message.channel.sendTyping();
    const targetUser = await resolveUser(message, userArg);
    if (!targetUser) return message.reply("Could not find that user.");

    const buf        = await generateNitroImage(message, targetUser, customText, isBoost);
    const attachment = new AttachmentBuilder(buf, { name: "nitro.png" });
    await message.channel.send({ files: [attachment] });
  } catch (err) {
    console.error("Error generating image:", err);
    message.reply("Something went wrong generating the image.");
  }
});

client.login(token);
