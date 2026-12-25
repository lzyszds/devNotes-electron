# Claude Desktop 配置提示词

把下面整段复制给另一台电脑上的 AI 执行：

```text
请帮我配置官方 Claude Desktop 客户端，不是 Claude Code。

目标：
1. 使用 Claude Desktop 的第三方推理 Gateway。
2. Gateway base URL 设置为：https://qlink.wallet8.top
3. 不要在 URL 后面添加 /v1。
4. 配置时使用我在当前会话中提供的 API Token；不要猜测、生成或替换 token。
5. 在 Claude Desktop 客户端的模型选择器中显示以下全部模型，并确保可以直接切换：

grok-4.7
deepseek-flash
gpt-6.3-astra
gpt-6.3sol
deepseek-v4-pro
claude-smart-ops

请使用 Claude Desktop 官方的第三方推理配置，不要修改 Claude Code 配置，不要编辑 MCP 配置，不要创建其他代理服务。

如果使用配置字段，请使用以下逻辑：
- inferenceProvider: gateway
- inferenceGatewayBaseUrl: https://qlink.wallet8.top
- inferenceGatewayApiKey: 使用我在当前会话中提供的 API Token
- inferenceGatewayAuthScheme: bearer
- inferenceModels: 上面列出的全部模型 ID

如果当前 Claude Desktop 版本不支持直接写入这些字段，请打开或指导我打开：
Help → Troubleshooting → Enable Developer Mode
然后进入：
Developer → Configure Third-Party Inference…

在 Gateway 配置中填写：
- Provider: Gateway
- Gateway base URL: https://qlink.wallet8.top
- Auth scheme: bearer
- API key: 使用我在当前会话中提供的 API Token
- Models: 填入上面全部模型 ID

配置完成后重启 Claude Desktop，并确认客户端的模型选择器中可以看到这些模型并可以逐个切换。

```
