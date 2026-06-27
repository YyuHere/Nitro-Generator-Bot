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
  const m  = String(d.getMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `Today at ${h}:${m} ${ap}`;
}

// ── Expiry randomisation ──────────────────────────────────────────────────────
const EXPIRY_POOL = [12, 15, 17, 21, 23, 26, 47];
function randomExpiry() {
  return EXPIRY_POOL[Math.floor(Math.random() * EXPIRY_POOL.length)];
}

// ── Gender-smart fallback avatar for unknown usernames ────────────────────────
const MALE_NAMES = new Set([
  "adam","alex","ali","ben","bob","brad","brian","charlie","chris","cole",
  "dan","dave","david","derek","dylan","eli","eric","ethan","evan","frank",
  "fred","gary","george","greg","henry","ian","jack","jake","james","jason",
  "jay","jeff","john","jon","jonathan","jordan","josh","justin","kevin","kyle",
  "leo","liam","logan","luke","mark","matt","max","michael","mike","nate",
  "nathan","nick","noah","oliver","oscar","paul","peter","phil","ryan","sam",
  "scott","sean","simon","steven","thomas","tim","tom","tyler","victor","will",
  "william","zack","zach","ahmed","ahmad","ali","omar","hassan","yusuf","enes",
  "burak","emre","mert","berk","can","cem","furkan","gokhan","kemal","serkan",
]);
const FEMALE_NAMES = new Set([
  "abby","alice","alicia","allie","alyssa","amy","anna","ashley","bella",
  "brittany","chloe","claire","crystal","diana","elena","ella","emily","emma",
  "faith","grace","hannah","haley","helen","isabella","ivy","jade","jasmine",
  "jessica","julia","kate","katie","kelly","kim","laura","lily","lisa","lucy",
  "luna","madison","mia","michelle","molly","natalie","nicole","olivia","rachel",
  "rebecca","riley","ruby","sarah","savannah","sierra","sofia","sophia","sophie",
  "stella","tiffany","victoria","violet","zoe","fatma","selin","merve","ayse",
  "elif","esra","irem","pinar","buse","zeynep","dilan","nisa","tugce","beyza",
]);

function detectGender(username) {
  const lower = username.toLowerCase().replace(/[^a-z]/g, "");
  if (MALE_NAMES.has(lower))   return "male";
  if (FEMALE_NAMES.has(lower)) return "female";
  // Try just the first word if name has underscores/dots
  const first = lower.split(/[\s_.\-0-9]+/)[0];
  if (MALE_NAMES.has(first))   return "male";
  if (FEMALE_NAMES.has(first)) return "female";
  return null; // unknown
}

async function getGenderedAvatar(username) {
  const gender  = detectGender(username);
  const index   = (Math.abs(username.charCodeAt(0) * 7 + username.length * 13) % 60) + 1;
  const category = gender === "female" ? "women" : "men";  // default to men when unknown
  const url = `https://randomuser.me/api/portraits/${category}/${index}.jpg`;
  try {
    const buf = await fetchBuf(url);
    return await loadImage(buf);
  } catch {
    return null;
  }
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
  const ts          = getTimestamp();

  // ── Layout (top → bottom) ─────────────────────────────────────────────────
  //
  //  ┌─ MESSAGE 1: Gifter (command author) ─────────────  y = 16 … ────────┐
  //  │  avatar      x=16  y=16  ⌀40                                        │
  //  │  name base   x=64  y=31  (14px bold, role colour)                   │
  //  │  timestamp   x=64+nameW+8  y=30  (11px, secondary)                  │
  //  │  cmd text    x=64  y=52  (14px, primary)                            │
  //  │  nitro embed x=64  y=68  w=720  h=embedH                            │
  //  └────────────────────────────────────────────────────────────────────-─┘
  //  gap: 20px
  //  ┌─ MESSAGE 2: Receiver (target user) ──────────────  y = 68+H+20 ─────┐
  //  │  avatar      x=16  y=M2_AV   ⌀40                                    │
  //  │  name base   x=64  y=M2_AV+15  (14px bold, white)                   │
  //  │  timestamp   x=64+nameW+8  y=M2_AV+14  (11px, secondary)            │
  //  │  msg text    x=64  y=M2_AV+35  (14px, primary)                      │
  //  └─────────────────────────────────────────────────────────────────────-┘

  const M1_AV_Y   = 16;
  const M1_NAME_Y = 31;
  const M1_TS_Y   = 30;
  const EMBED_Y   = 42;   // tucked right below the name/timestamp header (~10px gap)
  const EMBED_BOT = EMBED_Y + embedH;

  const M2_AV_Y   = EMBED_BOT + 20;
  const M2_NAME_Y = M2_AV_Y + 15;
  const M2_TS_Y   = M2_AV_Y + 14;
  const M2_MSG_Y  = M2_AV_Y + 35;

  const CH = M2_MSG_Y + 22;

  // ── Build canvas ──────────────────────────────────────────────────────────
  const canvas = createCanvas(CW, CH);
  const ctx    = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.fillStyle = DISCORD_BG;
  ctx.fillRect(0, 0, CW, CH);

  // ════════ MESSAGE 1 – Gifter (command author) ═════════════════════════════
  if (senderImg) {
    clipCircle(ctx, senderImg, PAD_L, M1_AV_Y, AV_W);
  } else {
    letterAvatar(ctx, senderName[0], PAD_L, M1_AV_Y, AV_W);
  }

  // Name (no BOT badge — this is a real user)
  ctx.font      = "bold 14px sans-serif";
  ctx.fillStyle = nameColor;
  ctx.fillText(senderName, TEXT_X, M1_NAME_Y);

  // Timestamp on the same line
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = TEXT_SECONDARY;
  const snW = ctx.measureText(senderName).width;
  ctx.fillText(ts, TEXT_X + snW + 8, M1_TS_Y);

  // Nitro box embed directly below the name/timestamp header
  ctx.drawImage(nitroBoxImg, TEXT_X, EMBED_Y, embedW, embedH);

  // ════════ MESSAGE 2 – Receiver (target user) ══════════════════════════════
  if (targetImg) {
    clipCircle(ctx, targetImg, PAD_L, M2_AV_Y, AV_W);
  } else {
    // Unknown user → random default Discord avatar colour
    const DEFAULT_COLORS = ["#5865f2", "#57f287", "#fee75c", "#ed4245", "#eb459e"];
    const fallbackColor  = DEFAULT_COLORS[Math.abs(targetUser.username.charCodeAt(0)) % DEFAULT_COLORS.length];
    letterAvatar(ctx, targetUser.username[0], PAD_L, M2_AV_Y, AV_W, fallbackColor);
  }

  // Target username
  ctx.font      = "bold 14px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(targetUser.username, TEXT_X, M2_NAME_Y);

  // Target timestamp on the same line
  const tunW = ctx.measureText(targetUser.username).width;
  ctx.font      = "11px sans-serif";
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.fillText(ts, TEXT_X + tunW + 8, M2_TS_Y);

  // Custom message text below username
  ctx.font      = "14px sans-serif";
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.fillText(customText || "", TEXT_X, M2_MSG_Y);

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
