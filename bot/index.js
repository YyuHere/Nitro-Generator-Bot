const { Client, GatewayIntentBits, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const https = require("https");
const fs = require("fs");
const path = require("path");

let token, prefix;
try {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
  token = process.env.DISCORD_TOKEN || config.token;
  prefix = process.env.PREFIX || config.prefix || "+";
} catch {
  token = process.env.DISCORD_TOKEN;
  prefix = process.env.PREFIX || "+";
}

if (!token || token === "YOUR_BOT_TOKEN_HERE") {
  console.error("ERROR: No bot token found. Set DISCORD_TOKEN env var or put your token in config.json");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

async function fetchImageBuffer(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    }).on("error", reject);
  });
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCircularImage(ctx, img, x, y, size) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, x, y, size, size);
  ctx.restore();
}

function drawGiftBox(ctx, x, y, isBoost) {
  const boxW = 90;
  const boxH = 90;
  const accent = isBoost ? "#ff73fa" : "#7289da";
  const ribbonColor = isBoost ? "#f47fff" : "#5865f2";

  ctx.fillStyle = "#2a2a40";
  roundedRect(ctx, x, y, boxW, boxH, 6);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.fillRect(x, y + 35, boxW, 18);

  ctx.fillStyle = ribbonColor;
  ctx.fillRect(x + 38, y, 14, boxH);

  ctx.fillStyle = ribbonColor;
  roundedRect(ctx, x + 25, y + 4, 20, 16, 8);
  ctx.fill();
  roundedRect(ctx, x + 45, y + 4, 20, 16, 8);
  ctx.fill();

  ctx.fillStyle = "#fff";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("🎁", x + boxW / 2, y + boxH - 12);
  ctx.textAlign = "left";

  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  roundedRect(ctx, x, y, boxW, boxH, 6);
  ctx.stroke();
}

async function generateNitroImage(avatarUrl, username, text, isBoost) {
  const W = 520;
  const H = 200;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#2f3136";
  roundedRect(ctx, 0, 0, W, H, 8);
  ctx.fill();

  ctx.fillStyle = "#36393f";
  roundedRect(ctx, 8, 8, W - 16, H - 16, 6);
  ctx.fill();

  const accentLeft = isBoost ? "#ff73fa" : "#5865f2";
  ctx.fillStyle = accentLeft;
  ctx.fillRect(8, 8, 4, H - 16);

  let avatarImg = null;
  try {
    const buf = await fetchImageBuffer(avatarUrl + "?size=64");
    avatarImg = await loadImage(buf);
  } catch {
    try {
      const buf = await fetchImageBuffer(avatarUrl);
      avatarImg = await loadImage(buf);
    } catch {
      avatarImg = null;
    }
  }

  const avatarX = 20;
  const avatarY = 20;
  const avatarSize = 44;

  if (avatarImg) {
    drawCircularImage(ctx, avatarImg, avatarX, avatarY, avatarSize);
  } else {
    ctx.fillStyle = isBoost ? "#ff73fa" : "#5865f2";
    ctx.beginPath();
    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(username.charAt(0).toUpperCase(), avatarX + avatarSize / 2, avatarY + avatarSize / 2 + 7);
    ctx.textAlign = "left";
  }

  const textX = avatarX + avatarSize + 10;

  ctx.fillStyle = isBoost ? "#ff73fa" : "#7289da";
  ctx.font = "bold 14px sans-serif";
  ctx.fillText(username, textX, avatarY + 14);

  const badgeW = 26;
  const badgeH = 14;
  const badgeX = textX + ctx.measureText(username).width + 5;
  const badgeY = avatarY + 3;
  ctx.fillStyle = "#5865f2";
  roundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 3);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 9px sans-serif";
  ctx.fillText("BOT", badgeX + 5, badgeY + 10);

  ctx.fillStyle = "#dcddde";
  ctx.font = "bold 15px sans-serif";
  const title = isBoost ? "You gifted a Nitro Boost!" : "You gifted a Nitro Classic subscription!";
  ctx.fillText(title, textX, avatarY + 34);

  ctx.fillStyle = "#b9bbbe";
  ctx.font = "13px sans-serif";
  const desc = text || (isBoost
    ? "If you want to claim this gift for yourself, go right ahead. We won't judge :)"
    : "If you want to claim this gift for yourself, go right ahead. We won't judge :)");

  const maxDescWidth = W - textX - 110;
  const words = desc.split(" ");
  let line = "";
  let descY = avatarY + 55;
  for (const word of words) {
    const test = line + word + " ";
    if (ctx.measureText(test).width > maxDescWidth && line !== "") {
      ctx.fillText(line.trim(), textX, descY);
      line = word + " ";
      descY += 17;
      if (descY > H - 55) break;
    } else {
      line = test;
    }
  }
  if (line.trim()) ctx.fillText(line.trim(), textX, descY);

  const btnY = H - 50;
  const btnW = 80;
  const btnH = 26;
  const btnColor = isBoost ? "#ff73fa" : "#5865f2";
  ctx.fillStyle = btnColor;
  roundedRect(ctx, textX, btnY, btnW, btnH, 4);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 12px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Open Gift", textX + btnW / 2, btnY + 17);
  ctx.textAlign = "left";

  ctx.fillStyle = "#72767d";
  ctx.font = "11px sans-serif";
  ctx.fillText("Expires in 47 hours", textX, H - 14);

  const giftX = W - 110;
  const giftY = (H - 90) / 2;
  drawGiftBox(ctx, giftX, giftY, isBoost);

  return canvas.toBuffer("image/png");
}

async function resolveUser(message, usernameArg) {
  if (!usernameArg) return null;

  const mentionMatch = usernameArg.match(/^<@!?(\d+)>$/);
  if (mentionMatch) {
    const userId = mentionMatch[1];
    try {
      const member = await message.guild.members.fetch(userId);
      return {
        username: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
      };
    } catch {
      return null;
    }
  }

  try {
    await message.guild.members.fetch();
    const member = message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase() === usernameArg.toLowerCase() ||
        m.displayName.toLowerCase() === usernameArg.toLowerCase() ||
        m.user.tag?.toLowerCase() === usernameArg.toLowerCase()
    );
    if (member) {
      return {
        username: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }),
      };
    }
  } catch {}

  return {
    username: usernameArg,
    avatarUrl: `https://cdn.discordapp.com/embed/avatars/${Math.floor(Math.random() * 6)}.png`,
  };
}

client.on("ready", () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Prefix: ${prefix}`);
  console.log(`Commands: ${prefix}boost [username] [text] | ${prefix}classic [username] [text]`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  if (!message.content.startsWith(prefix)) return;

  const content = message.content.slice(prefix.length).trim();
  const spaceIdx = content.indexOf(" ");
  const command = spaceIdx === -1 ? content.toLowerCase() : content.slice(0, spaceIdx).toLowerCase();
  const args = spaceIdx === -1 ? "" : content.slice(spaceIdx + 1).trim();

  if (command !== "boost" && command !== "classic") return;

  const isBoost = command === "boost";

  const argParts = args.split(" ");
  const usernameArg = argParts[0] || "";
  const customText = argParts.slice(1).join(" ").trim();

  if (!usernameArg) {
    return message.reply(`Usage: \`${prefix}${command} [username or @mention] [optional text]\``);
  }

  try {
    await message.channel.sendTyping();

    const user = await resolveUser(message, usernameArg);
    if (!user) {
      return message.reply("Could not find that user.");
    }

    const imageBuffer = await generateNitroImage(
      user.avatarUrl,
      user.username,
      customText,
      isBoost
    );

    const attachment = new AttachmentBuilder(imageBuffer, { name: "nitro.png" });
    await message.channel.send({
      content: `${isBoost ? "🚀" : "💎"} **@${user.username}**`,
      files: [attachment],
    });
  } catch (err) {
    console.error("Error generating image:", err);
    message.reply("Something went wrong generating the image.");
  }
});

client.login(token);
