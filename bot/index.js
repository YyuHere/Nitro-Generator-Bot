const { Client, GatewayIntentBits, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");

// ── Config ────────────────────────────────────────────────────────────────────
let token, prefix;
try {
  const config = JSON.parse(
    fs.readFileSync(path.join(__dirname, "config.json"), "utf8")
  );
  token = process.env.DISCORD_TOKEN || config.token;
  prefix = process.env.PREFIX || config.prefix || "+";
} catch {
  token = process.env.DISCORD_TOKEN;
  prefix = process.env.PREFIX || "+";
}

if (!token || token === "YOUR_BOT_TOKEN_HERE") {
  console.error(
    "ERROR: No bot token. Set DISCORD_TOKEN env var or update config.json"
  );
  process.exit(1);
}

// ── Discord client ────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function fetchImageBuffer(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, (res) => {
      // Follow a single redirect
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchImageBuffer(res.headers.location).then(resolve).catch(reject);
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function drawCircle(ctx, img, x, y, size) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, x, y, size, size);
  ctx.restore();
}

function getTimestamp() {
  const now = new Date();
  let h = now.getHours();
  const m = String(now.getMinutes()).padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `Today at ${h}:${m} ${ampm}`;
}

async function tryLoadAvatar(url) {
  for (const size of ["?size=64", "?size=128", ""]) {
    try {
      const buf = await fetchImageBuffer(url + size);
      return await loadImage(buf);
    } catch { /* try next */ }
  }
  return null;
}

// ── Template positions (measured from 647×280 template.png) ──────────────────
//
//  TOP ROW  (command sender — covers y=5..62)
//    Avatar   : x=13, y=18, size=34 (circular)
//    Name     : x=56, y=30  (bold, member color)
//    Timestamp: x=56 + nameWidth + 6, y=29  (#72767d)
//    Cmd text : x=56, y=47  (#dcddde)
//    Red line : y=63, h=2   (#883f42)
//
//  BOTTOM ROW  (target user — covers y=218..261)
//    Avatar   : x=64, y=220, size=32 (circular)
//    Name     : x=102, y=233  (bold, white)
//    Timestamp: x=102 + nameWidth + 5, y=232  (#72767d)
//    Msg text : x=102, y=249  (#dcddde)

const TEMPLATE_PATH = path.join(__dirname, "assets", "template.png");

const POSITIONS = {
  // backgrounds (colors sampled from the actual image)
  topBg:    "#36393f",  // y=5..62
  botBg:    "#46423c",  // y=218..261 (inside the bot embed area)

  // top row
  topAv:    { x: 13,  y: 18,  size: 34 },
  topName:  { x: 56,  y: 30 },
  topTime:  { y: 29 },
  topCmd:   { x: 56,  y: 47 },
  divider:  { y: 63,  h: 2,  color: "#883f42" },

  // bottom row
  botAv:    { x: 64,  y: 220, size: 32 },
  botName:  { x: 102, y: 233 },
  botTime:  { y: 232 },
  botMsg:   { x: 102, y: 249 },
};

// ── Image generation ──────────────────────────────────────────────────────────
async function generateNitroImage(message, targetUser, customText, isBoost) {
  const template = await loadImage(TEMPLATE_PATH);
  const W = template.width;   // 647
  const H = template.height;  // 280

  const canvas = createCanvas(W, H);
  const ctx    = canvas.getContext("2d");

  // 1. Draw the full template as the base
  ctx.drawImage(template, 0, 0);

  // ── Patch top sender row ─────────────────────────────────────────────────
  ctx.fillStyle = POSITIONS.topBg;
  ctx.fillRect(0, 5, W, 57);               // clear old sender row

  // Fetch sender avatar
  const senderAvatarUrl = message.author.displayAvatarURL({
    extension: "png", size: 64, forceStatic: true,
  });
  const senderImg = await tryLoadAvatar(senderAvatarUrl);
  if (senderImg) {
    drawCircle(ctx, senderImg, POSITIONS.topAv.x, POSITIONS.topAv.y, POSITIONS.topAv.size);
  }

  // Sender name (use member display color if available)
  const senderName = message.member?.displayName || message.author.username;
  const nameColor  = message.member?.displayHexColor;
  ctx.font      = "bold 13px sans-serif";
  ctx.fillStyle = nameColor && nameColor !== "#000000" ? nameColor : "#ffffff";
  ctx.fillText(senderName, POSITIONS.topName.x, POSITIONS.topName.y);

  // Sender timestamp
  const senderNameWidth = ctx.measureText(senderName).width;
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = "#72767d";
  ctx.fillText(getTimestamp(), POSITIONS.topName.x + senderNameWidth + 6, POSITIONS.topTime.y);

  // Command text line
  const cmdText = `${prefix}${isBoost ? "boost" : "classic"} ${targetUser.username} ${customText}`.trim();
  ctx.font      = "13px sans-serif";
  ctx.fillStyle = "#dcddde";
  ctx.fillText(cmdText, POSITIONS.topCmd.x, POSITIONS.topCmd.y);

  // Restore red divider
  ctx.fillStyle = POSITIONS.divider.color;
  ctx.fillRect(0, POSITIONS.divider.y, W, POSITIONS.divider.h);

  // ── Patch bottom target user row ────────────────────────────────────────
  ctx.fillStyle = POSITIONS.botBg;
  ctx.fillRect(0, 218, W, 44);             // clear old target row

  // Fetch target avatar
  const targetImg = await tryLoadAvatar(targetUser.avatarUrl);
  if (targetImg) {
    drawCircle(ctx, targetImg, POSITIONS.botAv.x, POSITIONS.botAv.y, POSITIONS.botAv.size);
  }

  // Target username
  ctx.font      = "bold 12px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(targetUser.username, POSITIONS.botName.x, POSITIONS.botName.y);

  // Target timestamp
  const targetNameWidth = ctx.measureText(targetUser.username).width;
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = "#72767d";
  ctx.fillText(getTimestamp(), POSITIONS.botName.x + targetNameWidth + 5, POSITIONS.botTime.y);

  // Target message text (custom text from command)
  ctx.font      = "13px sans-serif";
  ctx.fillStyle = "#dcddde";
  ctx.fillText(customText || "", POSITIONS.botMsg.x, POSITIONS.botMsg.y);

  return canvas.toBuffer("image/png");
}

// ── User resolution ───────────────────────────────────────────────────────────
async function resolveUser(message, arg) {
  if (!arg) return null;

  const mentionId = arg.match(/^<@!?(\d+)>$/)?.[1];
  if (mentionId) {
    try {
      const member = await message.guild.members.fetch(mentionId);
      return {
        username: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
      };
    } catch { return null; }
  }

  try {
    await message.guild.members.fetch();
    const member = message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase()   === arg.toLowerCase() ||
        m.displayName.toLowerCase()     === arg.toLowerCase() ||
        (m.user.tag || "").toLowerCase() === arg.toLowerCase()
    );
    if (member) {
      return {
        username: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
      };
    }
  } catch { /* fall through */ }

  // Unknown user — use a default avatar
  return {
    username: arg,
    avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Math.abs(arg.charCodeAt(0) % 6)}.png`,
  };
}

// ── Event handlers ────────────────────────────────────────────────────────────
client.once("clientReady", () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Prefix: ${prefix}`);
  console.log(`Commands: ${prefix}boost [user] [text]  |  ${prefix}classic [user] [text]`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  if (!message.content.startsWith(prefix)) return;

  const content  = message.content.slice(prefix.length).trim();
  const spaceIdx = content.indexOf(" ");
  const command  = (spaceIdx === -1 ? content : content.slice(0, spaceIdx)).toLowerCase();
  const args     = spaceIdx === -1 ? "" : content.slice(spaceIdx + 1).trim();

  if (command !== "boost" && command !== "classic") return;

  const isBoost   = command === "boost";
  const parts     = args.split(" ");
  const userArg   = parts[0] || "";
  const customText = parts.slice(1).join(" ").trim();

  if (!userArg) {
    return message.reply(
      `Usage: \`${prefix}${command} [username or @mention] [text]\``
    );
  }

  try {
    await message.channel.sendTyping();

    const targetUser = await resolveUser(message, userArg);
    if (!targetUser) {
      return message.reply("Could not find that user.");
    }

    const imageBuffer = await generateNitroImage(message, targetUser, customText, isBoost);
    const attachment  = new AttachmentBuilder(imageBuffer, { name: "nitro.png" });

    await message.channel.send({ files: [attachment] });
  } catch (err) {
    console.error("Error generating image:", err);
    message.reply("Something went wrong generating the image.");
  }
});

client.login(token);
