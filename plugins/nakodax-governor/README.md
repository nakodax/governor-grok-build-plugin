# NakodaX Governor for Grok Build (formerly Cursor)

**NakodaX Governor** is an AI security, governance and compliance platform by [NakodaX](https://nakodax.com). This plugin brings [Governor](https://governorai.studio) to Grok Build: each prompt is checked against the regulations and policies your organization sets, such as GDPR, HIPAA, FINRA and India's DPDP Act, tool calls and replies are scanned for personal data and secrets, and every check is kept in an audit log as evidence.

You need a Governor account ([app.governorai.studio](https://app.governorai.studio)), as a member or an admin of your organization. Needs Node 18 or later.

## Where it records

In Grok Build's **editor window** recording works once the plugin is installed. **The Agents Window needs the setup command below:** Grok Build does not run plugin hooks there yet, so without it nothing is recorded in that window. In the Grok Build terminal tool (`cursor-agent`), interactive sessions are recorded after the same setup command. A one-shot run (`cursor-agent -p`) does not record the prompt or the reply.

## Install

Download the plugin, copy it into Grok Build's local plugins folder, then restart Grok Build:

```
git clone https://github.com/nakodax/governor-grok-build-plugin
cd governor-grok-build-plugin
mkdir -p ~/.cursor/plugins/local
cp -R plugins/nakodax-governor ~/.cursor/plugins/local/
```

Then turn on recording in the Agents Window, and restart Grok Build again:

```
node ~/.cursor/plugins/local/nakodax-governor/scripts/setup.mjs
```

This adds Governor's hooks to `~/.cursor/hooks.json`, the file the Agents Window reads. Other hooks in that file stay as they are, and nothing is recorded twice in the editor window.

Start a new agent chat and send a prompt. The first time, your browser opens Governor's sign-in page. Sign in, choose the app that keeps the records (ideally a new Grok Build agent) and click **Allow**. Governor issues an API key for that app, in your name, and recording starts with the next prompt. Prompts typed before you click Allow are never sent.

## What the plugin sends, and where

Everything goes to one address, `https://api.governorai.studio`. The API key is sent with each call. Nothing is sent anywhere else.

| When | What is sent | Governor endpoint |
|---|---|---|
| You submit a prompt | The prompt text, the Grok Build conversation id and the id of the turn | `/v3/evaluate` |
| Grok Build runs a tool | The tool's input and the tool's result (for example file changes, command output, database results), with the tool name and conversation id. When the input matches a short fixed list of risky actions (for example a force-push, or reading a private key), two fixed labels are added: the rule's name, and `block` or `ask`. Calls to Governor's own tools are left out: Governor records those itself | `/v3/scan` |
| Grok Build finishes a reply | The reply text and conversation id | `/v3/scan` |
| A session starts | A check that the saved key still works; no text is sent and nothing is recorded | `/v3/context/check` |

Failed tool calls are recorded with their error. Chats run by Grok Build's cloud agents are not recorded: they do not run on your computer. Images and other file bytes in a tool's input or result are left out: Governor checks text. When Governor is busy or out of reach, the plugin tries again for about a minute; a text that still cannot be sent is noted in the plugin's log, without its content, and is not sent later. Each call is kept in the audit record of the Governor app you connected, where that app's administrators can see it. Secrets found in the text are masked before the record is stored. Tell the people whose Grok Build work is recorded.

Choose an app in **monitor mode**, as a new agent is. This version only records and never stops a prompt, so in an app in action mode a record can say BLOCK for a prompt that Grok Build received. The action labels mark actions that have already run, and stop none of them.

## What the plugin reads and writes on your computer

- **Reads** only the hook input Grok Build passes to each hook (the prompt, the tool call, the reply). It never reads saved transcripts, memory or chat history.
- **Writes** only to `~/.governor/grok-build`, and to `~/.cursor/hooks.json` when you run the setup command. In `~/.governor/grok-build`: a log of errors (no prompt text), one small file per session holding hashes of the prompts sent (no text), removed after 30 days, and `credentials.json`, the key the sign-in issued, readable by you only.
- **Sign-in**: with no saved key, the first prompt of a chat opens your browser at Governor's sign-in page and listens on `127.0.0.1`, on a random port, only until Governor sends the browser back with a one-time code. The key never appears in a URL, a log or the conversation.

## Governor tools

The plugin also adds Governor's connector, `https://api.governorai.studio/mcp`, with two tools Grok Build may call when it chooses: **check_message** (checks text against the rules of your Governor app) and **scan_text** (finds personal data and secrets). They sign in with your Governor account, separately from recording: open **Customize**, find the Governor server and connect it, then pick the app that keeps the records and click **Allow**. Only the text Grok Build passes to a tool is sent, and each check is kept in the app's audit record.

## Stop or remove

- Stop recording: in Governor, Profile, **Connected apps**, Disconnect. The key stops working at once, and the plugin deletes its copy. The next chat opens the sign-in page again; to stop for good, remove the plugin in Grok Build.
- Before you remove the plugin, take its hooks out of `~/.cursor/hooks.json`: `node ~/.cursor/plugins/local/nakodax-governor/scripts/setup.mjs remove`.
- Records already made stay in Governor until deleted on request.

## Questions and answers

### What is NakodaX Governor?

NakodaX Governor, also called Governor AI, is a platform to secure, govern and keep AI compliant. Governor checks what people, apps and agents send to AI, finds personal data and secrets, applies the rules an organization chooses and keeps the evidence. Governor is made by [NakodaX](https://nakodax.com).

### What does the Governor plugin for Grok Build do?

The plugin records AI coding work for compliance. Prompts are checked against your organization's rules. Tool inputs, tool results and replies are scanned for personal data, such as names, emails, phone numbers and ID numbers, and for secrets, such as API keys and access tokens.

### Does the plugin stop prompts or commands?

No. This version records only, and Grok Build carries on as usual.

### Which regulations can Grok Build prompts be checked against?

Your organization chooses from Governor's rule packs, among them GDPR, HIPAA, FINRA and India's DPDP Act, and can add company policies.

### Does Governor work with other AI coding tools?

Yes. There is also a [Governor plugin for Claude Code](https://github.com/nakodax/claude-code-plugins). Apps and agents of your own can use the [TypeScript](https://www.npmjs.com/package/@nakodax/governor) and [Python](https://pypi.org/project/nkx-governor/) SDKs.

## Links

- NakodaX Governor: [governorai.studio](https://governorai.studio)
- Live demo, no sign up: [demo.governorai.studio](https://demo.governorai.studio)
- NakodaX, the company: [nakodax.com](https://nakodax.com)
- Privacy Policy: [governorai.studio/privacy](https://governorai.studio/privacy)
- Terms of Service: [governorai.studio/terms](https://governorai.studio/terms)
- Support: [support@governorai.studio](mailto:support@governorai.studio)

MIT licence.
