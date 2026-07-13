import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const packageJsonPath = path.join(projectRoot, "package.json");
  const pkg = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const oldSectionId = findCommandPrefix(pkg);
  const oldPortKey = `${oldSectionId}.port`;
  const originalConfig = {
    name: typeof pkg.name === "string" ? pkg.name : "",
    displayName: typeof pkg.displayName === "string" ? pkg.displayName : undefined,
    publisher: typeof pkg.publisher === "string" ? pkg.publisher : "",
    serverPort: pkg.contributes?.configuration?.properties?.[oldPortKey]?.default
  };

  console.log("当前配置：");
  console.log(`- name: ${originalConfig.name}`);
  console.log(`- displayName: ${originalConfig.displayName ?? "(无)"}`);
  console.log(`- publisher: ${originalConfig.publisher || "(无)"}`);
  console.log(`- commandPrefix: ${oldSectionId}`);
  console.log(`- port: ${originalConfig.serverPort ?? "(无)"}`);
  console.log("");

  const answers = hasCliAnswers(args)
    ? resolveCliAnswers(args, originalConfig, oldSectionId)
    : await askQuestions(originalConfig, oldSectionId);
  const commandPrefix = answers.commandPrefix;

  await replaceTextInProject(projectRoot, oldSectionId, commandPrefix);

  // 段 ID 已全局替换，需重新读入再改字段，避免写回过期对象
  const nextPkg = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const portPropertyKey = `${commandPrefix}.port`;
  nextPkg.name = answers.name;
  nextPkg.displayName = answers.displayName;
  nextPkg.publisher = answers.publisher;
  const portConfig = nextPkg.contributes?.configuration?.properties?.[portPropertyKey];
  if (portConfig) {
    portConfig.default = Number(answers.port);
  }
  await writeFile(packageJsonPath, `${JSON.stringify(nextPkg, null, 2)}\n`, "utf8");

  // 先替换更长的 displayName，避免包名是显示名子串时先替换包名把显示名改坏
  if (originalConfig.displayName) {
    await replaceTextInProject(projectRoot, originalConfig.displayName, answers.displayName);
  }
  if (originalConfig.name) {
    await replaceTextInProject(projectRoot, originalConfig.name, answers.name);
  }
  if (typeof originalConfig.serverPort === "number" && Number.isInteger(originalConfig.serverPort)) {
    // 端口数字易与文档示例撞车，不能做无差别全文替换
    await replacePortInProject(
      projectRoot,
      String(originalConfig.serverPort),
      String(answers.port)
    );
  }
  // README 一级标题与 displayName 对齐（标题可能曾与 displayName 不一致）
  await updateReadmeTitles(answers.displayName);

  console.log("已完成模板重置：");
  console.log(`- name: ${nextPkg.name}`);
  console.log(`- displayName: ${nextPkg.displayName}`);
  console.log(`- publisher: ${nextPkg.publisher}`);
  console.log(`- commandPrefix: ${commandPrefix}`);
  console.log(`- port: ${portConfig?.default ?? answers.port}`);
}

function hasCliAnswers(args) {
  return Boolean(
    args.name || args.displayName || args.publisher || args.commandPrefix || args.port
  );
}

function resolveCliAnswers(args, originalConfig, oldSectionId) {
  const name = toValidPackageName(args.name ?? originalConfig.name, "--name");
  const displayName = toValidDisplayName(
    args.displayName ?? originalConfig.displayName ?? "",
    "--display-name"
  );
  assertNameDisplayUnique(name, displayName);
  return {
    name,
    displayName,
    publisher: toValidPublisher(args.publisher ?? originalConfig.publisher, "--publisher"),
    port: toValidServerPort(
      args.port ?? (originalConfig.serverPort != null ? String(originalConfig.serverPort) : ""),
      "--port"
    ),
    commandPrefix: toValidCommandPrefix(args.commandPrefix ?? oldSectionId, "--command-prefix")
  };
}

async function askQuestions(originalConfig, oldSectionId) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("替换风险提示（全文替换，请保证各字段足够独特）：");
    console.log("- 包名 / 显示名：二者不能互为子串（如 foo 与 foo-Server 会互相误伤）");
    console.log("- 端口：会改配置与文档中的默认端口；勿与无关示例端口混用同一数字做「改完再改回」测试");
    console.log("- commandPrefix：全局唯一；填完整段 ID，脚本不会再自动拼 Extension");
    console.log("- publisher：只写入 package.json，不做全文替换");
    console.log("");

    const name = await askUntilValid(
      rl,
      `请输入包名（须唯一；勿做成显示名的前缀/子串）(当前: ${originalConfig.name || "无"})`,
      (value) => toValidPackageName(value, "包名")
    );
    const displayName = await askUntilValid(
      rl,
      `请输入显示名（须唯一；勿包含包名全文）(当前: ${originalConfig.displayName || "无"})`,
      (value) => {
        const next = toValidDisplayName(value, "显示名");
        assertNameDisplayUnique(name, next);
        return next;
      }
    );
    const publisher = await askUntilValid(
      rl,
      `请输入 publisher（Marketplace 发布者 ID）(当前: ${originalConfig.publisher || "无"})`,
      (value) => toValidPublisher(value, "publisher")
    );
    const port = await askUntilValid(
      rl,
      `请输入默认端口（正整数 1-65535；会替换文档/示例里的同端口）(当前: ${originalConfig.serverPort ?? "无"})`,
      (value) => toValidServerPort(value, "端口")
    );
    const commandPrefix = await askUntilValid(
      rl,
      `请输入 commandPrefix（完整唯一段 ID，如 myAppExtension）(当前: ${oldSectionId})`,
      (value) => toValidCommandPrefix(value, "commandPrefix")
    );
    return { name, displayName, publisher, port, commandPrefix };
  } finally {
    rl.close();
  }
}

async function askUntilValid(rl, label, validate) {
  for (;;) {
    const value = (await rl.question(`${label}: `)).trim();
    try {
      return validate(value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(message);
    }
  }
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      result.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      throw new Error(`不支持的参数: ${token}`);
    }
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`参数 ${token} 缺少值`);
    }
    result[toCamelCase(key)] = value;
    index += 1;
  }
  return result;
}

function toCamelCase(raw) {
  return raw.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function findCommandPrefix(packageJson) {
  const firstCommand = packageJson?.contributes?.commands?.[0]?.command;
  if (!firstCommand || !firstCommand.includes(".")) {
    throw new Error("无法从 package.json 推导 commandPrefix，请先检查 contributes.commands");
  }
  return firstCommand.split(".")[0];
}

function isValidPackageName(input) {
  const value = input.trim();
  if (!value || value.includes(" ")) return false;
  if (value.startsWith("@")) {
    return /^@[a-z0-9][a-z0-9-_]*\/[a-z0-9][a-z0-9-._]*$/.test(value);
  }
  return /^[a-z0-9][a-z0-9-._]*$/.test(value);
}

function toValidPackageName(input, label = "包名") {
  const value = String(input ?? "").trim();
  if (!value) {
    throw new Error(`${label} 不能为空`);
  }
  if (!isValidPackageName(value)) {
    throw new Error(
      `${label} 格式无效，当前收到: ${input}。示例: my-vsce-server 或 @scope/my-vsce-server（需小写）`
    );
  }
  return value;
}

function toValidDisplayName(input, label = "显示名") {
  const value = String(input ?? "").trim();
  if (!value) {
    throw new Error(`${label} 不能为空，当前收到: ${input}`);
  }
  return value;
}

function toValidPublisher(input, label = "publisher") {
  const value = String(input ?? "").trim();
  if (!value) {
    throw new Error(`${label} 不能为空，当前收到: ${input}`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(value)) {
    throw new Error(
      `${label} 格式无效，当前收到: ${input}。示例: local、my-publisher（字母数字与连字符）`
    );
  }
  return value;
}

// 全文替换下互为子串会连环误伤，往返也难还原
function assertNameDisplayUnique(name, displayName) {
  if (name && displayName && name !== displayName) {
    if (displayName.includes(name)) {
      throw new Error(
        `显示名包含包名全文，替换会误伤。请改成互不包含的值（包名=${name}，显示名=${displayName}）`
      );
    }
    if (name.includes(displayName)) {
      throw new Error(
        `包名包含显示名全文，替换会误伤。请改成互不包含的值（包名=${name}，显示名=${displayName}）`
      );
    }
  }
}

// 必须是正整数；另限制 <=65535，避免非法端口写入配置
function toValidServerPort(input, label = "端口") {
  const value = String(input ?? "").trim();
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`${label} 必须是正整数，当前收到: ${input}`);
  }
  if (port > 65535) {
    throw new Error(`${label} 不能超过 65535，当前收到: ${input}`);
  }
  return port;
}

function toValidCommandPrefix(input, label = "commandPrefix") {
  const value = String(input ?? "").trim();
  if (!value) {
    throw new Error(`${label} 不能为空，当前收到: ${input}`);
  }
  if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(value)) {
    throw new Error(
      `${label} 需以字母开头，仅含字母与数字，当前收到: ${input}。示例: nodeServerExtension、nodeServerExtension`
    );
  }
  return value;
}

async function updateReadmeTitles(displayName) {
  const files = ["README.md", "README.en.md", "README.vsce.md"];
  for (const file of files) {
    const fullPath = path.join(projectRoot, file);
    const raw = await readFile(fullPath, "utf8");
    const next = raw.replace(/^# .+$/m, `# ${displayName}`);
    if (next !== raw) {
      await writeFile(fullPath, next, "utf8");
    }
  }
}

async function replaceTextInProject(targetDir, fromText, toText) {
  if (!fromText || fromText === toText) return;
  const entries = await readdir(targetDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
    const fullPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await replaceTextInProject(fullPath, fromText, toText);
      continue;
    }
    if (entry.name.endsWith(".vsix")) continue;
    const raw = await readFile(fullPath, "utf8");
    if (!raw.includes(fromText)) continue;
    const next = raw.split(fromText).join(toText);
    await writeFile(fullPath, next, "utf8");
  }
}

// 跳过 scripts/，并跳过 `--port N` 示例行；只替换独立端口数字，避免 3610→13610 时把已写入的 13610 误改成 113610
async function replacePortInProject(targetDir, fromPort, toPort) {
  if (!fromPort || fromPort === toPort) return;
  const entries = await readdir(targetDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
    if (entry.name === "scripts") continue;
    const fullPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await replacePortInProject(fullPath, fromPort, toPort);
      continue;
    }
    if (entry.name.endsWith(".vsix")) continue;
    // package.json 端口已按数字写入，再跑字符串替换容易在新旧端口互为子串时二次污染
    if (entry.name === "package.json" && targetDir === projectRoot) continue;
    const raw = await readFile(fullPath, "utf8");
    if (!raw.includes(fromPort)) continue;
    const next = raw
      .split("\n")
      .map((line) => {
        if (/(^|[\s"'`])--port\s+\d+/.test(line)) return line;
        return line.replace(new RegExp(`(?<!\\d)${escapeRegExp(fromPort)}(?!\\d)`, "g"), toPort);
      })
      .join("\n");
    if (next !== raw) {
      await writeFile(fullPath, next, "utf8");
    }
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function printHelp() {
  console.log(`用法:
# 交互模式
node ./scripts/reset-template.mjs

# 参数模式
node ./scripts/reset-template.mjs \\
  --name my-template-extension \\
  --display-name "My Template Extension" \\
  --publisher local \\
  --command-prefix nodeServerExtension \\
  --port 3610

说明:
- --name: package.json name（小写，可 scoped；须唯一，勿作为显示名子串）
- --display-name: package.json displayName（须唯一，勿包含包名全文）
- --publisher: package.json publisher（只写入 package.json）
- --command-prefix: VSCode 完整段 ID（全局唯一，不会自动拼 Extension）
- --port: 默认服务端口（正整数 1-65535；会替换文档中同端口）
- 未传的参数沿用当前 package.json 中的值
- 包名与显示名互为子串会被拒绝，避免全文替换误伤
`);
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[reset-template] 失败: ${message}`);
  process.exit(1);
});
