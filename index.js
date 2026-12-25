const TOOLS = [
  { name: "list_repos", description: "List the GitHub repositories on the account",
    inputSchema: { type: "object", properties: {} } },
  { name: "read_file", description: "Read a file from a repo",
    inputSchema: { type: "object", properties: {
      repo: { type: "string", description: "owner/name" },
      path: { type: "string" }, branch: { type: "string" } },
      required: ["repo", "path"] } },
  { name: "write_file", description: "Create or update a file in a repo and commit it",
    inputSchema: { type: "object", properties: {
      repo: { type: "string", description: "owner/name" },
      path: { type: "string" }, content: { type: "string" },
      message: { type: "string" }, branch: { type: "string" } },
      required: ["repo", "path", "content"] } }
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== `/mcp/${env.MCP_SECRET}`) return new Response("not found", { status: 404 });
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

    const msg = await request.json();
    if (msg.id === undefined) return new Response(null, { status: 202 }); // notifications

    try {
      let result;
      if (msg.method === "initialize") {
        result = { protocolVersion: "2025-03-26", capabilities: { tools: {} },
          serverInfo: { name: "github-mcp", version: "1.0.0" } };
      } else if (msg.method === "tools/list") {
        result = { tools: TOOLS };
      } else if (msg.method === "tools/call") {
        result = await callTool(msg.params.name, msg.params.arguments || {}, env);
      } else if (msg.method === "ping") {
        result = {};
      } else {
        return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      }
      return json({ jsonrpc: "2.0", id: msg.id, result });
    } catch (e) {
      return json({ jsonrpc: "2.0", id: msg.id,
        result: { content: [{ type: "text", text: "Error: " + e.message }], isError: true } });
    }
  }
};

async function callTool(name, a, env) {
  let text;
  const ref = a.branch ? `?ref=${a.branch}` : "";
  if (name === "list_repos") {
    const repos = await gh(env, "/user/repos?per_page=100&sort=updated");
    text = repos.map(r => r.full_name).join("\n");
  } else if (name === "read_file") {
    const f = await gh(env, `/repos/${a.repo}/contents/${a.path}${ref}`);
    text = decode(f.content);
  } else if (name === "write_file") {
    let sha;
    try { sha = (await gh(env, `/repos/${a.repo}/contents/${a.path}${ref}`)).sha; } catch (e) {}
    await gh(env, `/repos/${a.repo}/contents/${a.path}`, { method: "PUT", body: JSON.stringify({
      message: a.message || `Update ${a.path}`, content: encode(a.content), sha, branch: a.branch }) });
    text = `Saved ${a.path} in ${a.repo}`;
  } else {
    throw new Error("Unknown tool " + name);
  }
  return { content: [{ type: "text", text }] };
}

async function gh(env, path, opts = {}) {
  const r = await fetch(`https://api.github.com${path}`, { ...opts, headers: {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json",
    "Content-Type": "application/json", "User-Agent": "github-mcp" } });
  const data = await r.json();
  if (!r.ok) throw new Error(data.message || r.status);
  return data;
}

function json(obj) {
  return new Response(JSON.stringify(obj), { headers: { "content-type": "application/json" } });
}

function decode(b64) {
  const bytes = Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
