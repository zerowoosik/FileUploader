const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 100 * 1024 * 1024);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeFilename(filename) {
  const normalized = String(filename || "file").replace(/\\/g, "/").normalize("NFC");
  const base = path.posix.basename(normalized);
  const clean = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
    .replace(/^\.+/, "")
    .trim();

  return clean || "file";
}

function getUniqueFilename(folderPath, filename) {
  if (!fs.existsSync(path.join(folderPath, filename))) {
    return filename;
  }

  const ext = path.extname(filename);
  const name = filename.slice(0, filename.length - ext.length) || "file";
  let counter = 2;

  while (fs.existsSync(path.join(folderPath, `${name} (${counter})${ext}`))) {
    counter += 1;
  }

  return `${name} (${counter})${ext}`;
}

function makeTimestampFolder(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");

  return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
}

function makeUploadFolder() {
  const base = makeTimestampFolder(new Date());
  let folderName = base;
  let counter = 2;

  while (fs.existsSync(path.join(UPLOAD_DIR, folderName))) {
    folderName = `${base}_${counter}`;
    counter += 1;
  }

  return folderName;
}

function encodeFilePath(folderName, filename) {
  return `${encodeURIComponent(folderName)}/${encodeURIComponent(filename)}`;
}

function isSafePathPart(value) {
  return value && value === path.basename(value) && value !== "." && value !== "..";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;

      if (size > MAX_UPLOAD_BYTES) {
        reject(new Error("업로드 가능한 최대 용량을 넘었습니다."));
        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function getBoundary(contentType) {
  const match = String(contentType || "").match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  return match ? match[1] || match[2] : "";
}

function decodePercentBytes(value, encoding) {
  const bytes = [];

  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "%" && /^[0-9a-fA-F]{2}$/.test(value.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(value.charCodeAt(i));
    }
  }

  if (/^(utf-?8)?$/i.test(encoding || "utf-8")) {
    return Buffer.from(bytes).toString("utf8");
  }

  if (/^(iso-8859-1|latin-?1)$/i.test(encoding || "")) {
    return Buffer.from(bytes).toString("latin1");
  }

  return decodeURIComponent(value);
}

function decodeFilenameStar(value) {
  const match = String(value || "").match(/^([^']*)'[^']*'(.*)$/);

  if (!match) {
    return decodeFilename(value);
  }

  try {
    return decodePercentBytes(match[2], match[1]);
  } catch {
    return decodeFilename(value);
  }
}

function decodeMimeWords(value) {
  return String(value || "").replace(
    /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,
    (match, charset, encoding, encodedText) => {
      try {
        let buffer;

        if (encoding.toLowerCase() === "b") {
          buffer = Buffer.from(encodedText, "base64");
        } else {
          const text = encodedText.replace(/_/g, " ");
          const bytes = [];

          for (let i = 0; i < text.length; i += 1) {
            if (text[i] === "=" && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
              bytes.push(Number.parseInt(text.slice(i + 1, i + 3), 16));
              i += 2;
            } else {
              bytes.push(text.charCodeAt(i));
            }
          }

          buffer = Buffer.from(bytes);
        }

        if (/^utf-?8$/i.test(charset)) {
          return buffer.toString("utf8");
        }

        if (/^(iso-8859-1|latin-?1)$/i.test(charset)) {
          return buffer.toString("latin1");
        }
      } catch {
        return match;
      }

      return match;
    },
  );
}

function decodeFilename(value) {
  let filename = decodeMimeWords(String(value || "").trim());

  if (/%[0-9a-fA-F]{2}/.test(filename)) {
    try {
      filename = decodeURIComponent(filename);
    } catch {
      // Keep the original value when percent decoding is malformed.
    }
  }

  const utf8 = Buffer.from(filename, "latin1").toString("utf8");
  if (utf8 && !utf8.includes("\uFFFD") && utf8 !== filename) {
    return utf8;
  }

  return filename;
}

function getHeaderLine(headers, name) {
  return headers
    .split("\r\n")
    .find((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`));
}

function getHeaderParam(headerLine, name) {
  if (!headerLine) return "";

  const headerValue = headerLine.slice(headerLine.indexOf(":") + 1);
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = headerValue.match(
    new RegExp(`(?:^|;)\\s*${escapedName}\\s*=\\s*(?:"((?:\\\\.|[^"])*)"|([^;\\r\\n]*))`, "i"),
  );

  if (!match) return "";

  return String(match[1] || match[2] || "")
    .replace(/\\(.)/g, "$1")
    .trim();
}

function getMultipartFilename(headers) {
  const contentDisposition = getHeaderLine(headers, "content-disposition");
  const encodedName = getHeaderParam(contentDisposition, "filename*");

  if (encodedName) {
    return decodeFilenameStar(encodedName);
  }

  return decodeFilename(getHeaderParam(contentDisposition, "filename"));
}

function parseMultipartFiles(body, boundary) {
  const boundaryText = `--${boundary}`;
  const boundaryBuffer = Buffer.from(boundaryText);
  const headerSeparator = Buffer.from("\r\n\r\n");
  const files = [];
  let position = 0;

  while (position < body.length) {
    const boundaryStart = body.indexOf(boundaryBuffer, position);
    if (boundaryStart === -1) break;

    const partStart = boundaryStart + boundaryBuffer.length;
    if (body[partStart] === 45 && body[partStart + 1] === 45) break;

    const headersStart = partStart + 2;
    const headersEnd = body.indexOf(headerSeparator, headersStart);
    if (headersEnd === -1) break;

    const headers = body.slice(headersStart, headersEnd).toString("latin1");
    const dataStart = headersEnd + 4;
    const nextBoundary = body.indexOf(Buffer.from(`\r\n${boundaryText}`), dataStart);
    if (nextBoundary === -1) break;

    const originalName = getMultipartFilename(headers);
    if (originalName) {
      files.push({
        originalName,
        data: body.slice(dataStart, nextBoundary),
      });
    }

    position = nextBoundary + 2;
  }

  return files;
}

function getFiles() {
  const files = [];

  fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .forEach((folder) => {
      const folderPath = path.join(UPLOAD_DIR, folder.name);

      fs.readdirSync(folderPath, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .forEach((entry) => {
          const filePath = path.join(folderPath, entry.name);
          const stat = fs.statSync(filePath);

          files.push({
            folderName: folder.name,
            name: entry.name,
            displayName: `${folder.name}/${entry.name}`,
            size: stat.size,
            modifiedAt: stat.mtime,
          });
        });
    });

  return files.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

function deleteUploadedFiles() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const fileCount = getFiles().length;

  fs.readdirSync(UPLOAD_DIR, { withFileTypes: true }).forEach((entry) => {
    fs.rmSync(path.join(UPLOAD_DIR, entry.name), { recursive: true, force: true });
  });

  return fileCount;
}

function renderHome(message) {
  const files = getFiles();
  const list = files
    .map((file) => {
      const href = `/files/${encodeFilePath(file.folderName, file.name)}`;
      const date = file.modifiedAt.toLocaleString("ko-KR");

      return `
        <li class="file-row">
          <a href="${href}" download>${escapeHtml(file.displayName)}</a>
          <span>${escapeHtml(formatBytes(file.size))} · ${escapeHtml(date)}</span>
        </li>`;
    })
    .join("");

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>파일 업로드</title>
  <style>
    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      padding: 16px;
      font-family: Arial, sans-serif;
      background: #f4f6f8;
      color: #222;
    }

    main {
      width: 100%;
      max-width: 640px;
      margin: 0 auto;
    }

    h1 {
      margin: 8px 0 16px;
      font-size: 24px;
      line-height: 1.2;
    }

    h2 {
      margin: 0 0 12px;
      font-size: 18px;
    }

    form,
    section {
      margin-bottom: 16px;
      padding: 14px;
      border: 1px solid #ddd;
      background: #fff;
    }

    .drop-zone {
      display: block;
      width: 100%;
      min-height: 132px;
      margin-bottom: 12px;
      padding: 22px 16px;
      border: 2px dashed #9aa7b5;
      background: #f8fafc;
      text-align: center;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }

    .drop-zone.is-dragging {
      border-color: #1769d1;
      background: #eef5ff;
    }

    .drop-title,
    .drop-action,
    .drop-summary {
      display: block;
    }

    .drop-title {
      margin-bottom: 10px;
      font-size: 18px;
      font-weight: bold;
    }

    .drop-action {
      width: fit-content;
      min-width: 116px;
      margin: 0 auto 10px;
      padding: 9px 14px;
      background: #e7edf3;
      color: #243447;
      font-size: 15px;
      font-weight: bold;
    }

    .drop-summary {
      color: #666;
      font-size: 14px;
      line-height: 1.35;
      word-break: break-all;
    }

    input[type="file"] {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }

    button {
      width: 100%;
      min-height: 46px;
      border: 0;
      background: #1769d1;
      color: #fff;
      font-size: 17px;
      font-weight: bold;
      cursor: pointer;
    }

    button:disabled {
      background: #8aaed8;
      cursor: not-allowed;
    }

    button:active {
      background: #0f56ad;
    }

    .selected-files {
      margin: 0 0 12px;
      padding: 0;
      list-style: none;
      border-top: 1px solid #ececec;
    }

    .selected-files li {
      display: flex;
      gap: 10px;
      justify-content: space-between;
      padding: 9px 0;
      border-bottom: 1px solid #ececec;
      font-size: 14px;
      line-height: 1.35;
    }

    .selected-files strong {
      min-width: 0;
      font-weight: normal;
      word-break: break-all;
    }

    .selected-files span {
      flex: 0 0 auto;
      color: #666;
      white-space: nowrap;
    }

    .progress-wrap {
      margin-bottom: 12px;
    }

    .progress-track {
      width: 100%;
      height: 14px;
      overflow: hidden;
      border: 1px solid #cbd5df;
      background: #edf1f5;
    }

    .progress-bar {
      width: 0;
      height: 100%;
      background: #1769d1;
      transition: width 0.1s linear;
    }

    .progress-text,
    .upload-status {
      margin-top: 6px;
      color: #555;
      font-size: 14px;
    }

    .progress-wrap.is-indeterminate .progress-bar {
      width: 35%;
      animation: progress-slide 1s ease-in-out infinite;
    }

    @keyframes progress-slide {
      0% {
        transform: translateX(-120%);
      }

      100% {
        transform: translateX(300%);
      }
    }

    .message {
      margin-bottom: 12px;
      padding: 10px;
      border: 1px solid #b8ddc1;
      background: #ecf8ef;
      color: #174c25;
      font-size: 15px;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .file-row {
      padding: 12px 0;
      border-top: 1px solid #ececec;
    }

    .file-row:first-child {
      border-top: 0;
    }

    a {
      display: block;
      margin-bottom: 5px;
      color: #075ab8;
      font-size: 17px;
      line-height: 1.35;
      word-break: break-all;
    }

    span,
    .empty {
      color: #666;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <main>
    <h1>파일 업로드</h1>
    ${message ? `<div class="message">${escapeHtml(message)}</div>` : ""}

    <form id="uploadForm" method="post" action="/upload" enctype="multipart/form-data">
      <label id="dropZone" class="drop-zone">
        <input id="fileInput" type="file" name="files" multiple>
        <span class="drop-title">업로드할 파일</span>
        <span class="drop-action">파일 선택</span>
        <span id="fileSummary" class="drop-summary">선택된 파일 없음</span>
      </label>
      <ul id="selectedFiles" class="selected-files" hidden></ul>
      <div id="progressWrap" class="progress-wrap" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>
        <div class="progress-track">
          <div id="progressBar" class="progress-bar"></div>
        </div>
        <div id="progressText" class="progress-text">0%</div>
      </div>
      <div id="uploadStatus" class="upload-status" role="status" aria-live="polite"></div>
      <button id="uploadButton" type="submit">업로드</button>
    </form>

    <section>
      <h2>다운로드</h2>
      ${files.length ? `<ul>${list}</ul>` : `<p class="empty">아직 업로드된 파일이 없습니다.</p>`}
    </section>
  </main>
  <script>
    (function () {
      const form = document.getElementById("uploadForm");
      const dropZone = document.getElementById("dropZone");
      const fileInput = document.getElementById("fileInput");
      const fileSummary = document.getElementById("fileSummary");
      const selectedFiles = document.getElementById("selectedFiles");
      const progressWrap = document.getElementById("progressWrap");
      const progressBar = document.getElementById("progressBar");
      const progressText = document.getElementById("progressText");
      const uploadStatus = document.getElementById("uploadStatus");
      const uploadButton = document.getElementById("uploadButton");
      let files = [];
      let dragDepth = 0;

      function formatBytes(bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
        return (bytes / 1024 / 1024).toFixed(1) + " MB";
      }

      function setProgress(percent) {
        const value = Math.max(0, Math.min(100, percent));
        progressWrap.classList.remove("is-indeterminate");
        progressWrap.setAttribute("aria-valuenow", String(value));
        progressBar.style.width = value + "%";
        progressText.textContent = value + "%";
      }

      function renderFiles() {
        const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

        selectedFiles.innerHTML = "";
        selectedFiles.hidden = files.length === 0;
        fileSummary.textContent = files.length
          ? files.length + "개 · " + formatBytes(totalBytes)
          : "선택된 파일 없음";

        files.forEach((file) => {
          const item = document.createElement("li");
          const name = document.createElement("strong");
          const size = document.createElement("span");

          name.textContent = file.name;
          size.textContent = formatBytes(file.size);
          item.append(name, size);
          selectedFiles.appendChild(item);
        });
      }

      function setFiles(nextFiles) {
        files = Array.from(nextFiles || []).filter((file) => file && file.name);
        uploadStatus.textContent = "";
        progressWrap.hidden = true;
        setProgress(0);
        renderFiles();
      }

      fileInput.addEventListener("change", () => {
        setFiles(fileInput.files);
      });

      ["dragenter", "dragover"].forEach((eventName) => {
        dropZone.addEventListener(eventName, (event) => {
          event.preventDefault();
          dragDepth += eventName === "dragenter" ? 1 : 0;
          dropZone.classList.add("is-dragging");
        });
      });

      dropZone.addEventListener("dragleave", (event) => {
        event.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
          dropZone.classList.remove("is-dragging");
        }
      });

      dropZone.addEventListener("drop", (event) => {
        event.preventDefault();
        dragDepth = 0;
        dropZone.classList.remove("is-dragging");

        if (event.dataTransfer && event.dataTransfer.files.length) {
          setFiles(event.dataTransfer.files);
        }
      });

      form.addEventListener("submit", (event) => {
        event.preventDefault();

        if (!files.length) {
          uploadStatus.textContent = "파일을 선택해주세요.";
          return;
        }

        const formData = new FormData();
        files.forEach((file) => formData.append("files", file, file.name));

        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/upload");
        xhr.responseType = "json";
        xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");

        uploadButton.disabled = true;
        uploadStatus.textContent = "업로드 중";
        progressWrap.hidden = false;
        setProgress(0);

        xhr.upload.addEventListener("progress", (event) => {
          if (!event.lengthComputable) {
            progressWrap.classList.add("is-indeterminate");
            progressText.textContent = "업로드 중";
            return;
          }

          setProgress(Math.round((event.loaded / event.total) * 100));
        });

        xhr.addEventListener("load", () => {
          const response = xhr.response || {};
          const message = response.message || "업로드가 완료되었습니다.";

          if (xhr.status >= 200 && xhr.status < 300) {
            setProgress(100);
            window.location.href = "/?message=" + encodeURIComponent(message);
            return;
          }

          uploadStatus.textContent = message;
          uploadButton.disabled = false;
        });

        xhr.addEventListener("error", () => {
          uploadStatus.textContent = "업로드 중 오류가 발생했습니다.";
          uploadButton.disabled = false;
        });

        xhr.send(formData);
      });
    })();
  </script>
</body>
</html>`;
}

function redirect(res, message) {
  res.writeHead(303, { Location: `/?message=${encodeURIComponent(message)}` });
  res.end();
}

function wantsJson(req) {
  return (
    String(req.headers["x-requested-with"] || "").toLowerCase() === "xmlhttprequest" ||
    String(req.headers.accept || "").includes("application/json")
  );
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendUploadResult(req, res, status, message) {
  if (wantsJson(req)) {
    sendJson(res, status, { message });
    return;
  }

  redirect(res, message);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderHome(url.searchParams.get("message") || ""));
      return;
    }

    if (req.method === "POST" && url.pathname === "/upload") {
      const boundary = getBoundary(req.headers["content-type"]);

      if (!boundary) {
        sendUploadResult(req, res, 400, "업로드 요청 형식이 올바르지 않습니다.");
        return;
      }

      const body = await readRequestBody(req);
      const files = parseMultipartFiles(body, boundary);

      if (!files.length) {
        sendUploadResult(req, res, 400, "선택된 파일이 없습니다.");
        return;
      }

      const folderName = makeUploadFolder();
      const folderPath = path.join(UPLOAD_DIR, folderName);

      fs.mkdirSync(folderPath, { recursive: true });
      files.forEach((file) => {
        const safeName = sanitizeFilename(file.originalName);
        const storedName = getUniqueFilename(folderPath, safeName);
        fs.writeFileSync(path.join(folderPath, storedName), file.data);
      });

      sendUploadResult(
        req,
        res,
        200,
        files.length === 1 ? "업로드가 완료되었습니다." : `${files.length}개 파일 업로드가 완료되었습니다.`,
      );
      return;
    }

    if (req.method === "GET" && url.pathname === "/deletes") {
      const deletedCount = deleteUploadedFiles();
      redirect(res, `${deletedCount}개 업로드 파일을 삭제했습니다.`);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/files/")) {
      const requestedPath = decodeURIComponent(url.pathname.slice("/files/".length));
      const parts = requestedPath.split("/");

      if (parts.length !== 2 || !isSafePathPart(parts[0]) || !isSafePathPart(parts[1])) {
        sendText(res, 400, "파일 경로가 올바르지 않습니다.");
        return;
      }

      const folderName = parts[0];
      const safeName = parts[1];
      const filePath = path.join(UPLOAD_DIR, folderName, safeName);

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        sendText(res, 404, "파일을 찾을 수 없습니다.");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendText(res, 404, "페이지를 찾을 수 없습니다.");
  } catch (error) {
    sendText(res, 500, error.message || "서버 오류가 발생했습니다.");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Upload directory: ${UPLOAD_DIR}`);
});
