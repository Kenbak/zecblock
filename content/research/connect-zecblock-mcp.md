---
title: "How do I connect Claude or ChatGPT to live Zcash data?"
summary: "Add https://api.zecblock.com/v1/mcp as a remote MCP server with no sign-in. Your assistant can then look up Zcash blocks, transactions, pools and fees, or run SQL."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
sources:
  - label: "ZecBlock MCP server: setup, tools and limits"
    url: "https://zecblock.com/docs/mcp"
  - label: "Claude: custom connectors using remote MCP"
    url: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
  - label: "OpenAI: connecting custom MCP servers in ChatGPT"
    url: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
  - label: "Zcash block 3,685,000"
    url: "https://zecblock.com/block/3685000"
tags: ["developers","ai"]
related: ["query-zcash-with-sql","latest-zcash-block","decode-raw-zcash-transaction"]
---


Add `https://api.zecblock.com/v1/mcp` to your assistant as a remote MCP server, with no sign-in. It can then look up Zcash data while it answers you, instead of relying on what it learned in training.

MCP is a standard way to give an AI assistant tools it can call. ZecBlock's server is free, read-only and needs no API key. The [MCP page](https://zecblock.com/docs/mcp) lists every tool.

## How do I add it to Claude?

On claude.ai, open [Customize, then Connectors](https://claude.ai/customize/connectors). Click Add, choose Add custom connector, paste the URL and continue. Confirm No sign-in as the sign-in method, then click Add.

To use it in a chat, click the plus button, open Connectors and switch it on. On Team and Enterprise plans, an owner adds the connector in the organization settings first.

In Claude Code it's one command.

```bash
claude mcp add --transport http zecblock https://api.zecblock.com/v1/mcp
```

## How do I add it to ChatGPT?

On ChatGPT's website, open Plugins, select the plus button and choose Add custom MCP server. Enter a name and the URL, choose no authentication, accept the risk warning and create the plugin. Install it, then type `@` in a new chat to pick it.

OpenAI's help page describes this for Business, Enterprise and Edu workspaces, where an admin may need to do it.

## What about Codex and other clients?

For Codex, run this.

```bash
codex mcp add zecblock --url https://api.zecblock.com/v1/mcp
```

Many other clients read a JSON configuration file. Add this entry next to any servers you already have.

```json
{
  "mcpServers": {
    "zecblock": {
      "url": "https://api.zecblock.com/v1/mcp"
    }
  }
}
```

If the client asks for a transport, choose Streamable HTTP. A client that can only start a program on your own computer can't use this URL.

Opening the URL in a browser shows an error, because the server only answers POST requests. That doesn't mean it's down.

## How can I tell the assistant really looked it up?

Ask about something with one fixed answer. This prompt works well: "Use the ZecBlock block tool to look up Zcash block 3685000. Give me the full hash, the transaction count and the total fees in zatoshis."

That block activated NU8, Zcash's December 2026 network upgrade. You should get these values, which match [the block page](https://zecblock.com/block/3685000).

```json
{
  "height": "3685000",
  "hash": "0000000000b7cbadd508a206f88840f5236549458080ddb3f5c2bfc07c1c210d",
  "transaction_count": 6,
  "total_fees": "115000"
}
```

Most clients let you expand the tool call to see what came back. If there is no tool call, the assistant answered from memory. Ask again and name the tool.

The latest block makes a poor test, because asking twice can give two different correct answers.

## What can I ask?

Single lookups work best with a complete identifier. Give the full transaction ID or address, since the tools don't accept shortened ones.

For totals and trends, ask the assistant to write SQL. It should read `sql_catalogue` first, which describes the tables, then run its query with `sql_query`. These are the same datasets as [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace.

Lists return at most 25 rows a page, and SQL returns at most 200. If you want a total, ask for the sum in the query itself. An assistant that adds up one page will give you a number that looks right and isn't.

SQL queries without a key share one allowance across all users. If it runs out, the tool says when to try again.

## What does ZecBlock see?

ZecBlock receives the lookup the assistant makes, such as the transaction ID. Your assistant's provider sees your question and the result.

The server can't take viewing keys or spending keys, and it can't send a transaction. Never paste a key into the chat. If a shielded amount comes back empty, it's encrypted on the chain, so the answer should say unknown and not zero.
