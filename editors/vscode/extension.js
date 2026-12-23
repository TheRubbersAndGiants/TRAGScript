// TRAGScript VS Code extension: launches `tragc lsp` and wires it to the
// editor using Node's built-in `child_process` and JSON-RPC Content-Length
// framing. No external npm dependencies are required.
"use strict";

const cp = require("node:child_process");
const vscode = require("vscode");

let serverProcess = null;
let diagnosticCollection = null;
let outputChannel = null;
let nextRequestId = 1;
let receiveBuffer = Buffer.alloc(0);
const documents = new Map();
let restartTimer = null;

function sendMessage(message) {
  if (!serverProcess || !serverProcess.stdin || serverProcess.killed) return;
  const body = JSON.stringify(message);
  const header = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n`;
  try {
    serverProcess.stdin.write(header + body);
  } catch (error) {
    outputChannel?.appendLine(`tragscript-lsp: failed to send message: ${error}`);
  }
}

function request(method, params) {
  const id = nextRequestId++;
  sendMessage({ jsonrpc: "2.0", id, method, params });
  return id;
}

function notify(method, params) {
  sendMessage({ jsonrpc: "2.0", method, params });
}

function handleMessage(message) {
  if (!message || typeof message !== "object") return;
  if (message.method === "textDocument/publishDiagnostics" && message.params) {
    const { uri, diagnostics = [] } = message.params;
    if (!diagnosticCollection) return;
    const converted = diagnostics.map((item) => {
      const range = item.range || {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 1 },
      };
      const vscodeRange = new vscode.Range(
        range.start.line,
        range.start.character,
        range.end.line,
        range.end.character,
      );
      const severity =
        item.severity === 2
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Error;
      const diagnostic = new vscode.Diagnostic(
        vscodeRange,
        String(item.message || "TRAGScript diagnostic"),
        severity,
      );
      diagnostic.source = item.source || "tragscript";
      if (item.code !== undefined) diagnostic.code = item.code;
      return diagnostic;
    });
    diagnosticCollection.set(vscode.Uri.parse(uri), converted);
    return;
  }
  if (message.id !== undefined && message.error) {
    outputChannel?.appendLine(
      `tragscript-lsp: request ${message.id} failed: ${message.error.message || "unknown error"}`,
    );
  }
}

function processBuffer() {
  while (true) {
    let headerEnd = receiveBuffer.indexOf("\r\n\r\n");
    let separatorLength = 4;
    if (headerEnd === -1) {
      const lfEnd = receiveBuffer.indexOf("\n\n");
      if (lfEnd === -1) return;
      headerEnd = lfEnd;
      separatorLength = 2;
    }
    const headerText = receiveBuffer.slice(0, headerEnd).toString("utf8");
    const match = /Content-Length:\s*(\d+)/i.exec(headerText);
    if (!match) {
      receiveBuffer = receiveBuffer.slice(headerEnd + separatorLength);
      continue;
    }
    const contentLength = Number(match[1]);
    const bodyStart = headerEnd + separatorLength;
    if (receiveBuffer.length < bodyStart + contentLength) return;
    const bodyText = receiveBuffer
      .slice(bodyStart, bodyStart + contentLength)
      .toString("utf8");
    receiveBuffer = receiveBuffer.slice(bodyStart + contentLength);
    try {
      handleMessage(JSON.parse(bodyText));
    } catch (error) {
      outputChannel?.appendLine(`tragscript-lsp: invalid message: ${error}`);
    }
  }
}

function startServer(context) {
  stopServer();
  if (!diagnosticCollection) {
    diagnosticCollection = vscode.languages.createDiagnosticCollection("tragscript");
  }
  const config = vscode.workspace.getConfiguration("tragscript");
  const command = config.get("lsp.command") || "tragc";
  const args = config.get("lsp.args") || ["lsp"];
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();

  outputChannel?.appendLine(`Starting language server: ${command} ${args.join(" ")}`);
  serverProcess = cp.spawn(command, args, {
    cwd: root,
    stdio: ["pipe", "pipe", "pipe"],
  });
  receiveBuffer = Buffer.alloc(0);
  documents.clear();

  serverProcess.stdout.on("data", (chunk) => {
    receiveBuffer = Buffer.concat([receiveBuffer, Buffer.from(chunk)]);
    processBuffer();
  });
  serverProcess.stderr.on("data", (chunk) => {
    outputChannel?.appendLine(String(chunk).trimEnd());
  });
  serverProcess.on("error", (error) => {
    outputChannel?.appendLine(`Failed to start '${command} ${args.join(" ")}': ${error.message}`);
  });
  serverProcess.on("exit", (code, signal) => {
    outputChannel?.appendLine(`Language server exited (code=${code}, signal=${signal})`);
    serverProcess = null;
  });

  request("initialize", {
    processId: process.pid,
    rootUri: vscode.workspace.workspaceFolders?.[0]?.uri.toString() || null,
    capabilities: {
      textDocument: {
        synchronization: { didSave: true },
        publishDiagnostics: {},
        hover: { contentFormat: ["markdown", "plaintext"] },
        completion: {
          completionItem: { snippetSupport: false },
        },
      },
      workspace: { configuration: false },
    },
    clientInfo: { name: "tragscript-vscode", version: "1.5.0" },
  });
  notify("initialized", {});
  sendOpenDocuments();
}

function stopServer() {
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (serverProcess) {
    const proc = serverProcess;
    serverProcess = null;
    try {
      proc.kill();
    } catch {
      // Best-effort shutdown.
    }
  }
  if (diagnosticCollection) diagnosticCollection.clear();
  documents.clear();
}

function sendOpenDocuments() {
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId === "tragscript" || /\.trag(?:script)?$/.test(doc.fileName)) {
      openDocument(doc);
    }
  }
}

function openDocument(document) {
  const key = document.uri.toString();
  documents.set(key, document);
  notify("textDocument/didOpen", {
    textDocument: {
      uri: key,
      languageId: "tragscript",
      version: document.version,
      text: document.getText(),
    },
  });
}

function activate(context) {
  outputChannel = vscode.window.createOutputChannel("TRAGScript Language Server");
  diagnosticCollection = vscode.languages.createDiagnosticCollection("tragscript");
  context.subscriptions.push(outputChannel, diagnosticCollection);

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (document.languageId !== "tragscript") return;
      if (serverProcess) openDocument(document);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId !== "tragscript") return;
      const key = event.document.uri.toString();
      if (!documents.has(key)) return;
      notify("textDocument/didChange", {
        textDocument: { uri: key, version: event.document.version },
        contentChanges: [{ text: event.document.getText() }],
      });
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.languageId !== "tragscript") return;
      notify("textDocument/didSave", {
        textDocument: { uri: document.uri.toString() },
        text: document.getText(),
      });
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      const key = document.uri.toString();
      if (!documents.has(key)) return;
      documents.delete(key);
      notify("textDocument/didClose", { textDocument: { uri: key } });
      diagnosticCollection?.delete(document.uri);
    }),
    vscode.commands.registerCommand("tragscript.restartServer", () => {
      startServer(context);
    }),
  );

  startServer(context);
}

function deactivate() {
  stopServer();
}

module.exports = { activate, deactivate };
