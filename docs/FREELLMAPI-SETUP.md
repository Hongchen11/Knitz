# Setting up FreeLLMAPI with Knitz

FreeLLMAPI is a unified inference gateway that provides an OpenAI-compatible API for various LLMs. You can use it as a custom API transport for the Knitz Agent.

## Table of Contents

- [Before You Begin](#before-you-begin)
- [How It Works](#how-it-works)
- [Setup Steps](#setup-steps)
- [Available Models](#available-models)
- [Troubleshooting](#troubleshooting)
- [API Preset Details](#api-preset-details)
- [Advanced Configuration](#advanced-configuration)
- [Browser-Based AI (Alternative)](#browser-based-ai-alternative)

## Before You Begin

**First, install FreeLLMAPI on your computer.** See [FREELLMAPI-INSTALL.md](./FREELLMAPI-INSTALL.md) for detailed installation instructions covering Docker and Node.js setup, configuration, and troubleshooting.

## How It Works

FreeLLMAPI acts as a gateway/proxy that connects to various LLM providers (Claude, GPT, Gemini, etc.) through a single OpenAI-compatible API interface. Knitz uses its built-in OpenAI-compatible client to communicate with your FreeLLMAPI gateway.

## Setup Steps

1. **Get your FreeLLMAPI details**:
   - Note your **Gateway Base URL** (for example `http://127.0.0.1:31415/v1` for a local gateway — the exact URL depends on your setup and operating system, so use the one your gateway reports).
   - Get your **API key** from your FreeLLMAPI dashboard or configuration.

2. **Configure the Agent API**:
   - Open **Knitz**.
   - Switch to the **Agent** tab in the sidebar.
   - Open **Settings**, choose **Help**, open **For developers** and click **Set up** next to **Use your own AI key**.
   - Select **FreeLLMAPI (OpenAI-compatible gateway)** from the **AI service** dropdown.
   - Verify the **Service web address** matches your gateway.
   - Paste your **API key**.
   - Click **Show models** to load available models from your gateway, or type a model ID manually.

3. **Test and save**:
   - Click **Test connection** to verify that Knitz can reach your gateway.
   - Click **Save and use**.

4. **Start chatting**:
   - The Agent will now use FreeLLMAPI for inference. Native tool calling and streaming are supported.

## Available Models

The model dropdown will populate with all models available through your FreeLLMAPI gateway. Common models include:
- `claude-3-5-sonnet` (default)
- `claude-3-5-sonnet-20241022`
- `gpt-4o-mini`
- `gpt-4o`
- `gemini-2.5-flash`

If your gateway doesn't return models, you can manually enter any valid model ID.

## Troubleshooting

- **Connection failed**: make sure the gateway is running and the port matches the Base URL. On Windows, confirm your firewall allows connections to the gateway port.
- **No models found**: some gateways require a valid API key before returning the model list. Check the key and click Show models again.
- **Model errors**: if the Agent fails to respond, check the FreeLLMAPI gateway logs for the specific error (for example upstream provider rate limits).
- **Rate limits**: FreeLLMAPI may impose rate limits. The Agent will automatically rotate to the next available account if a rate limit is hit.

## API Preset Details

| Property | Value |
|----------|-------|
| Preset ID | `freellmapi` |
| Default Base URL | `http://127.0.0.1:31415/v1` |
| Default Model | `claude-3-5-sonnet` |
| Requires API Key | Yes |

## Advanced Configuration

For advanced users configuring FreeLLMAPI manually:

1. **Service web address**: Must point to your FreeLLMAPI gateway's `/v1` endpoint
2. **API Key**: Store securely - it's used for the `Authorization: Bearer` header
3. **Model Selection**: Choose models supported by your upstream provider

## Browser-Based AI (Alternative)

If you prefer browser-based AI (Claude.ai, ChatGPT, etc.) instead of API-based:
- Use the regular account system in Knitz
- Add accounts through the Accounts panel
- Switch between browser accounts using the provider hotkeys (Alt+1, Alt+2, etc.)

The FreeLLMAPI setup above is specifically for the **Agent** feature, which provides a unified interface for running autonomous AI operations.
