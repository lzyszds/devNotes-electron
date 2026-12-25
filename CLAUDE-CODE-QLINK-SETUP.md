# Claude Code 直连 qlink 配置说明

本文用于在另一台电脑上配置 Claude Code，使其：

- 直接访问 `https://qlink.wallet8.top/`；
- 可以使用 `/model` 或 `claude --model` 切换模型；
- 配置文件中不包含任何真实 token；
- 尽可能暴露 qlink 当前可用的全部模型。

本文可以直接交给另一位 AI 执行。执行 AI 必须先读取现有配置，再合并修改，不能覆盖掉用户已有的 hooks、statusLine、权限、主题和其他设置。

---

## 1. 目标配置

Claude Code 的全局配置文件：

```text
~/.claude/settings.json
```

直连 qlink 时，核心配置应当是：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://qlink.wallet8.top",
    "ANTHROPIC_AUTH_TOKEN": "",
    "CLAUDE_CODE_EFFORT_LEVEL": "max"
  },
  "model": "gpt-6.3-astra"
}
```

注意：`ANTHROPIC_BASE_URL` 不要写成 `http://127.0.0.1:3456`，也不要擅自写成 `https://qlink.wallet8.top/v1`。

Claude Code 会在这个 base URL 后请求 Anthropic Messages API 路径，例如：

```text
https://qlink.wallet8.top/v1/messages
https://qlink.wallet8.top/v1/models
```

如果把 `/v1` 也写进 `ANTHROPIC_BASE_URL`，部分客户端会拼出错误的：

```text
https://qlink.wallet8.top/v1/v1/messages
```

---

## 2. 重要的 token 约束

本配置模板故意将 token 留空：

```json
"ANTHROPIC_AUTH_TOKEN": ""
```

不要从当前电脑、聊天记录、旧配置、代理配置或日志中复制真实 token，也不要让执行 AI 猜测 token。

但是，执行配置前必须做一次实际验证。若 qlink 要求鉴权，空 token 无法完成请求。当前已知的 qlink 行为是：没有 `Authorization`、`x-api-key` 或其他有效 API key 时，模型接口会返回 API key required 类错误。

因此有两种结果：

### 2.1 qlink 允许空 token

如果 `/v1/models` 在空 token 下返回模型清单，则保留空 token，继续完成配置和模型选择器设置。

### 2.2 qlink 要求 token

如果 `/v1/models` 返回 `401`、`403` 或 `API_KEY_REQUIRED`：

1. 不要绕过鉴权；
2. 不要生成或猜测 token；
3. 保留文档要求的空 token配置；
4. 明确告诉用户：直连地址可达，但 qlink 要求用户自行提供 token，因此当前不能声称“已经可以直接调用模型”；
5. 让用户自行将 token 写入用户级私密配置或当前 shell 环境后再测试。

如果用户随后提供 token，优先写入未纳入 Git 的用户级文件，不要写到仓库提交文件中。例如：

```text
~/.claude/settings.local.json
```

不要把真实 token 写入：

```text
项目目录/.claude/settings.json
项目目录/.env
README.md
本文档
Git 仓库中的任何文件
```

---

## 3. 执行前必须检查的内容

执行 AI 先运行以下检查：

```bash
printf '%s\n' '--- Claude Code ---'
command -v claude || true
claude --version || true

printf '%s\n' '--- User config ---'
ls -la "$HOME/.claude" 2>/dev/null || true

printf '%s\n' '--- Existing settings ---'
if [ -f "$HOME/.claude/settings.json" ]; then
  jq 'del(.env.ANTHROPIC_AUTH_TOKEN, .env.ANTHROPIC_API_KEY)' \
    "$HOME/.claude/settings.json"
fi

printf '%s\n' '--- Existing environment ---'
env | LC_ALL=C sort | grep -E '^(ANTHROPIC|CLAUDE_CODE|CLAUDE_MODEL)' \
  | sed -E 's/(KEY|TOKEN|SECRET|PASSWORD)=.*/\1=<redacted>/' || true
```

检查重点：

- 是否已经存在 `~/.claude/settings.json`；
- 是否已有 `env`、`hooks`、`statusLine`、`permissions`、`modelPicker`；
- 是否存在旧的 `ANTHROPIC_BASE_URL`；
- 是否存在旧的 `ANTHROPIC_MODEL`；
- 是否已有项目级 `.claude/settings.local.json` 覆盖全局设置；
- 是否有其他代理环境变量干扰请求。

不要使用 `git stash` 来临时保存用户工作区改动。

---

## 4. 配置合并规则

修改 `~/.claude/settings.json` 时遵守以下规则：

1. 先读取完整文件；
2. 保留所有原有顶层配置；
3. 只修改与 qlink 直连和模型选择相关的字段；
4. `env` 对象必须合并，不能整体替换；
5. `hooks`、`permissions`、`statusLine`、`enabledPlugins` 等数组或对象必须保留；
6. 不复制当前电脑的真实 token；
7. 不创建本地 `3456` 代理；
8. 不创建或修改 `~/Library/LaunchAgents/dev.oc.proxy.plist`；
9. 不修改系统网络代理 `7890`；
10. 不修改项目源代码；
11. 不修改版本号，不构建发布包，不创建 GitHub Release。

---

## 5. 必须移除的旧配置

如果全局配置中存在以下内容，执行 AI 应按本节处理。

### 5.1 移除本地 3456 地址

把：

```json
"ANTHROPIC_BASE_URL": "http://127.0.0.1:3456"
```

改为：

```json
"ANTHROPIC_BASE_URL": "https://qlink.wallet8.top"
```

### 5.2 不要保留旧的固定模型环境变量

如果存在：

```json
"ANTHROPIC_MODEL": "deepseek-flash"
```

建议删除 `ANTHROPIC_MODEL` 这一项，而不是让它固定某一个模型。

原因是环境变量会覆盖普通的默认模型设置，可能导致：

- `settings.json` 中写的是 `gpt-6.3-astra`；
- 启动后却始终使用 `deepseek-flash`；
- `/model` 看起来可以切换，但新会话又被环境变量切回旧模型。

默认模型使用顶层配置：

```json
"model": "gpt-6.3-astra"
```

如果用户明确要求固定默认模型，也可以把 `ANTHROPIC_MODEL` 设置成同一个模型 ID，但不要同时维护两个不同的默认模型来源。

### 5.3 清理不适用于直连的本地模型映射

以下内容属于本机 `oc-proxy` 的本地逻辑，直连 qlink 时不要迁移：

- `~/.config/oc-proxy/config.json`；
- `~/.config/oc-proxy/mapping.json`；
- `~/.config/oc-proxy/models.json`；
- `proxy.qlink.ts`；
- `dev.oc.proxy.plist`；
- `claude-proxy-guard.sh`；
- 任何把 `127.0.0.1:3456` 转发到 qlink 的脚本。

---

## 6. 模型选择器配置

为了让 `/model` 中显示 qlink 模型，使用 Claude Code 的 `modelPicker` 配置。

建议结构：

```json
{
  "modelPicker": {
    "options": [
      {
        "model": "gpt-6.3-astra",
        "label": "GPT-6.3 Astra",
        "description": "qlink 直连"
      }
    ],
    "replaceBuiltInOptions": true
  }
}
```

`replaceBuiltInOptions: true` 表示选择器以这里列出的模型为准。要实现“全部模型可切换”，不能只保留一个默认模型。

### 6.1 模型清单的首选来源

如果 token 有效，执行 AI 应优先读取 qlink 的真实模型接口：

```bash
BASE_URL="https://qlink.wallet8.top"
TOKEN=""

curl --fail-with-body --silent --show-error --max-time 20 \
  "$BASE_URL/v1/models" \
  -H "Authorization: Bearer $TOKEN" \
  -H "x-api-key: $TOKEN"
```

如果请求成功，使用返回的 `data[].id` 生成 `modelPicker.options`。不要手工改写模型 ID，不要给 ID 追加日期后缀，不要把展示名称当成模型 ID。

模型选择器条目可以按下面的形式生成：

```json
{
  "model": "返回的真实模型 ID",
  "label": "返回的真实模型 ID",
  "description": "qlink 直连"
}
```

生成后去重，并保留一个稳定的默认模型：

```json
"model": "gpt-6.3-astra"
```

如果 qlink 返回的清单中没有 `gpt-6.3-astra`，默认模型改为返回清单中实际存在且用户指定的模型，不要凭空创建模型 ID。

### 6.2 当前已知的模型清单

如果模型接口暂时无法查询，可以先使用下面这份当前已知清单作为候选项。它来自现有环境的缓存，不保证 qlink 当前仍然全部开放；配置完成后仍应以 qlink 的 `/v1/models` 返回结果为准。

```text
minimax-m3
minimax-m2.7
minimax-m2.5
kimi-k3
kimi-k2.7-code
kimi-k2.6
longcat-2.0
kimi-k2.5
glm-5.2
glm-5.3-flash
glm-5.3
glm-5.1
glm-5
deepseek-v4-pro
deepseek-v4-flash
deepseek-flash
deepseek-v4.1-flash
deepseek-v4-flash-vision-exp
qwen3.7-max
qwen3.8-max
qwen3.8-flash
qwen3.7-plus
qwen3.6-plus
qwen3.5-plus
mimo-v2-pro
mimo-v2-omni
mimo-v2.5-pro
mimo-v2.5
hy4-preview
hy3
hy3-preview
gpt-5.6-luna
grok-4.5
grok-4.6
grok-4.7
muse-spark-1.3-contributor
muse-spark-1.2-contributor
omen-alpha
```

使用缓存清单时，模型选择器示例可以写成：

```json
{
  "modelPicker": {
    "options": [
      { "model": "minimax-m3", "label": "minimax-m3", "description": "qlink 直连" },
      { "model": "minimax-m2.7", "label": "minimax-m2.7", "description": "qlink 直连" },
      { "model": "minimax-m2.5", "label": "minimax-m2.5", "description": "qlink 直连" },
      { "model": "kimi-k3", "label": "kimi-k3", "description": "qlink 直连" },
      { "model": "kimi-k2.7-code", "label": "kimi-k2.7-code", "description": "qlink 直连" },
      { "model": "kimi-k2.6", "label": "kimi-k2.6", "description": "qlink 直连" },
      { "model": "longcat-2.0", "label": "longcat-2.0", "description": "qlink 直连" },
      { "model": "kimi-k2.5", "label": "kimi-k2.5", "description": "qlink 直连" },
      { "model": "glm-5.2", "label": "glm-5.2", "description": "qlink 直连" },
      { "model": "glm-5.3-flash", "label": "glm-5.3-flash", "description": "qlink 直连" },
      { "model": "glm-5.3", "label": "glm-5.3", "description": "qlink 直连" },
      { "model": "glm-5.1", "label": "glm-5.1", "description": "qlink 直连" },
      { "model": "glm-5", "label": "glm-5", "description": "qlink 直连" },
      { "model": "deepseek-v4-pro", "label": "deepseek-v4-pro", "description": "qlink 直连" },
      { "model": "deepseek-v4-flash", "label": "deepseek-v4-flash", "description": "qlink 直连" },
      { "model": "deepseek-flash", "label": "deepseek-flash", "description": "qlink 直连" },
      { "model": "deepseek-v4.1-flash", "label": "deepseek-v4.1-flash", "description": "qlink 直连" },
      { "model": "deepseek-v4-flash-vision-exp", "label": "deepseek-v4-flash-vision-exp", "description": "qlink 直连" },
      { "model": "qwen3.7-max", "label": "qwen3.7-max", "description": "qlink 直连" },
      { "model": "qwen3.8-max", "label": "qwen3.8-max", "description": "qlink 直连" },
      { "model": "qwen3.8-flash", "label": "qwen3.8-flash", "description": "qlink 直连" },
      { "model": "qwen3.7-plus", "label": "qwen3.7-plus", "description": "qlink 直连" },
      { "model": "qwen3.6-plus", "label": "qwen3.6-plus", "description": "qlink 直连" },
      { "model": "qwen3.5-plus", "label": "qwen3.5-plus", "description": "qlink 直连" },
      { "model": "mimo-v2-pro", "label": "mimo-v2-pro", "description": "qlink 直连" },
      { "model": "mimo-v2-omni", "label": "mimo-v2-omni", "description": "qlink 直连" },
      { "model": "mimo-v2.5-pro", "label": "mimo-v2.5-pro", "description": "qlink 直连" },
      { "model": "mimo-v2.5", "label": "mimo-v2.5", "description": "qlink 直连" },
      { "model": "hy4-preview", "label": "hy4-preview", "description": "qlink 直连" },
      { "model": "hy3", "label": "hy3", "description": "qlink 直连" },
      { "model": "hy3-preview", "label": "hy3-preview", "description": "qlink 直连" },
      { "model": "gpt-5.6-luna", "label": "gpt-5.6-luna", "description": "qlink 直连" },
      { "model": "grok-4.5", "label": "grok-4.5", "description": "qlink 直连" },
      { "model": "grok-4.6", "label": "grok-4.6", "description": "qlink 直连" },
      { "model": "grok-4.7", "label": "grok-4.7", "description": "qlink 直连" },
      { "model": "muse-spark-1.3-contributor", "label": "muse-spark-1.3-contributor", "description": "qlink 直连" },
      { "model": "muse-spark-1.2-contributor", "label": "muse-spark-1.2-contributor", "description": "qlink 直连" },
      { "model": "omen-alpha", "label": "omen-alpha", "description": "qlink 直连" }
    ],
    "replaceBuiltInOptions": true
  }
}
```

如果某个模型接口返回 `404`、`400` 或模型不存在，不要保留该条目作为可用模型；从选择器中删除它，并以接口清单为准。

---

## 7. 推荐的最终配置形态

最终 `~/.claude/settings.json` 至少应满足以下结构。执行 AI 必须把这个结构合并进现有文件，而不是直接覆盖整个文件：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://qlink.wallet8.top",
    "ANTHROPIC_AUTH_TOKEN": "",
    "CLAUDE_CODE_EFFORT_LEVEL": "max"
  },
  "model": "gpt-6.3-astra",
  "modelPicker": {
    "options": [
      {
        "model": "gpt-6.3-astra",
        "label": "gpt-6.3-astra",
        "description": "qlink 直连"
      }
    ],
    "replaceBuiltInOptions": true
  }
}
```

这里的 `options` 只是最小可运行示例。要使用全部模型，应使用第 6 节中的真实接口清单或缓存清单填充它。

如果用户要求继续使用已有的 `hooks`、`statusLine`、主题和权限，必须全部保留。例如不要因为写入 `env` 而删除：

```json
"hooks": { ... }
"statusLine": { ... }
"permissions": { ... }
"theme": "..."
```

---

## 8. 模型切换方式

配置完成并重启 Claude Code 后，可以使用：

### 8.1 交互式切换

在 Claude Code 中输入：

```text
/model
```

然后选择模型。

### 8.2 启动时指定模型

```bash
claude --model gpt-6.3-astra
```

或者：

```bash
claude --model deepseek-v4-pro
```

模型 ID 必须是 qlink `/v1/models` 返回的真实 ID，或者已经确认 qlink 支持的 ID。

### 8.3 临时环境变量切换

只建议临时调试使用：

```bash
ANTHROPIC_MODEL=deepseek-v4-pro claude
```

不要把这个环境变量长期写死成某个模型，否则会干扰 `/model` 和 `settings.json` 的默认模型设置。

---

## 9. 验证步骤

### 9.1 验证配置 JSON

```bash
jq empty "$HOME/.claude/settings.json"
```

必须返回成功。

### 9.2 验证 base URL

```bash
jq -r '.env.ANTHROPIC_BASE_URL' "$HOME/.claude/settings.json"
```

期望输出：

```text
https://qlink.wallet8.top
```

如果输出包含 `127.0.0.1:3456`，说明没有完成直连迁移。

### 9.3 验证模型接口

如果 token 按要求保持空值：

```bash
BASE_URL="$(jq -r '.env.ANTHROPIC_BASE_URL' "$HOME/.claude/settings.json")"
TOKEN="$(jq -r '.env.ANTHROPIC_AUTH_TOKEN // empty' "$HOME/.claude/settings.json")"

curl --silent --show-error --max-time 20 \
  "$BASE_URL/v1/models" \
  -H "Authorization: Bearer $TOKEN" \
  -H "x-api-key: $TOKEN" \
  -D /tmp/claude-qlink-headers.txt \
  -o /tmp/claude-qlink-models.json

printf '%s\n' '--- response headers ---'
sed -n '1,20p' /tmp/claude-qlink-headers.txt

printf '%s\n' '--- response body ---'
jq . /tmp/claude-qlink-models.json 2>/dev/null || cat /tmp/claude-qlink-models.json
```

不要把 `/tmp/claude-qlink-models.json` 或响应头提交到 Git；如果响应中包含敏感信息，验证后删除临时文件。

### 9.4 验证 Claude Code 启动

先不要进行高成本任务，只启动并查看模型选择器：

```bash
claude --model gpt-6.3-astra
```

然后输入：

```text
/model
```

确认：

- 没有请求 `127.0.0.1:3456`；
- 模型列表中可以看到配置的 qlink 模型；
- 选择模型后，新请求的 model ID 发生变化；
- 没有被旧的 `ANTHROPIC_MODEL` 环境变量强制切回某个模型。

如果空 token 导致鉴权失败，应停止验证请求并按第 2 节报告，不要反复重试。

---

## 10. 常见错误

### 错误一：仍然访问 `127.0.0.1:3456`

原因通常是：

- 项目级 `.claude/settings.local.json` 覆盖了全局配置；
- shell 中导出了旧的 `ANTHROPIC_BASE_URL`；
- Claude Code 没有重启，仍使用旧会话环境；
- AI 只改了项目设置，没有改用户级设置。

排查：

```bash
env | grep '^ANTHROPIC_BASE_URL=' || true
find . -path '*/.claude/settings*.json' -type f -maxdepth 4 -print
```

修改配置后关闭旧 Claude Code 进程，再启动新会话。

### 错误二：`/model` 只有一个模型

原因通常是：

- `modelPicker.options` 只有一个条目；
- `replaceBuiltInOptions` 为 `true`，但没有填充全部模型；
- 执行 AI 把模型展示名写进了 `model`，而不是使用真实模型 ID；
- qlink `/v1/models` 返回鉴权错误，无法生成动态清单。

处理方式：

1. 先验证 `/v1/models`；
2. 使用返回的 `data[].id` 生成所有 `modelPicker.options`；
3. 保留 `replaceBuiltInOptions: true`；
4. 重启 Claude Code。

### 错误三：请求地址变成 `/v1/v1/messages`

原因是 `ANTHROPIC_BASE_URL` 错误地写成了带 `/v1` 的地址。

修复为：

```text
https://qlink.wallet8.top
```

### 错误四：401 或 `API_KEY_REQUIRED`

这表示 qlink 需要鉴权。空 token 配置本身没有问题，但不能在需要鉴权的服务上完成真实请求。

不要：

- 猜 token；
- 从本机旧配置复制 token；
- 把第三方账号凭据写进 Git；
- 通过修改请求绕过鉴权。

应让用户自行提供有效 token，并写入用户级私密配置后再验证。

### 错误五：修改后默认模型仍不是目标模型

检查是否还存在：

```bash
env | grep '^ANTHROPIC_MODEL=' || true
```

如果存在旧值，删除 shell 启动文件中的旧导出，并删除 `settings.json` 中的 `env.ANTHROPIC_MODEL`。默认模型只保留：

```json
"model": "gpt-6.3-astra"
```

---

## 11. 执行 AI 的最终交付要求

完成后，执行 AI 只需要向用户报告以下内容：

1. 修改了哪个配置文件；
2. `ANTHROPIC_BASE_URL` 是否已改成 `https://qlink.wallet8.top`；
3. 是否移除了旧的 `ANTHROPIC_MODEL` 固定值；
4. `modelPicker` 是否已填充全部可查询模型；
5. `/v1/models` 返回的 HTTP 状态码；
6. 空 token 是否导致鉴权失败；
7. 是否需要用户自行补充 token；
8. 是否需要重启 Claude Code。

绝对不要在报告中输出 token、API key、Authorization header、完整响应中的敏感字段或任何密码。

---

## 12. 一句话配置目标

最终效果应是：

```text
Claude Code -> https://qlink.wallet8.top/v1/messages
```

而不是：

```text
Claude Code -> http://127.0.0.1:3456 -> https://qlink.wallet8.top/v1/messages
```
