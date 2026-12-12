import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MAX_ARCHIVE_BYTES, openArchive, writeArchive } from './archive-file.mjs';
import { db, closeDatabase, CONFIG_ROOT, DATA_ROOT, GALLERY_ROOT, PROJECTS_ROOT, now } from './db.mjs';
import { body, httpError } from './http-request.mjs';
import { validateVector } from './vector.mjs';
import { flowRoot, verifyWorkflowAssets } from './workflows/storage.mjs';

const MODELS_CONFIG_PATH = path.join(CONFIG_ROOT, 'models.json');

const BACKUP_REQUIRED_SCHEMA = {
  projects: ['id', 'name', 'description', 'cover_image_id', 'default_model_id', 'current_version_id', 'current_image_id', 'draft_json', 'is_favorite', 'deleted_at', 'created_at', 'updated_at'],
  messages: ['id', 'project_id', 'role', 'message_type', 'content_json', 'created_at'],
  generation_tasks: ['id', 'project_id', 'user_message_id', 'operation_type', 'model_id', 'model_snapshot_json', 'params_json', 'input_json', 'status', 'error_json', 'started_at', 'finished_at', 'created_at'],
  image_versions: ['id', 'project_id', 'task_id', 'parent_version_id', 'version_number', 'operation_type', 'selected_image_id', 'status', 'deleted_at', 'created_at'],
  images: ['id', 'project_id', 'version_id', 'task_id', 'source_type', 'file_path', 'mime_type', 'width', 'height', 'file_size', 'created_at'],
  version_inputs: ['version_id', 'image_id', 'input_role'],
};
// These tables were introduced after the core project/version schema. A
// missing table is created by db.mjs after restore for backwards-compatible
// backups, but a present table must still have the expected fields.
const BACKUP_OPTIONAL_SCHEMA = {
  workflows: ['id','definition','updated_at'],
  workflow_runs: ['id','state','updated_at'],
  text_recognitions: ['image_id', 'vision_model_id', 'vision_model_fingerprint', 'model_name', 'segments_json', 'created_at'],
  gallery_entries: ['id', 'title', 'category', 'prompt', 'style_prompt', 'image_path', 'source', 'created_at', 'updated_at'],
  model_execution_logs: ['id', 'project_id', 'task_id', 'model_id', 'model_name', 'model_type', 'operation_type', 'phase', 'status', 'prompt_text', 'request_json', 'response_json', 'reasoning_text', 'duration_ms', 'error_json', 'started_at', 'finished_at', 'created_at'],
};

export function invalidArchive(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Archive paths are attacker-controlled. Convert separators before validation
// and require a non-empty relative path that cannot escape its assigned root.
export function safeArchiveRelative(value, label = '压缩包路径') {
  const relative = String(value || '').replaceAll('\\', '/');
  if (!relative || relative.includes('\0') || relative.startsWith('/') || /^[A-Za-z]:/i.test(relative)
    || relative.split('/').some(part => !part || /[:<>"|?*]/.test(part) || /[. ]$/.test(part))) {
    throw invalidArchive(`${label}无效，不能包含绝对路径或 ..`);
  }
  return relative;
}

export function archivePathWithin(root, relative, label) {
  const base = path.resolve(root);
  const absolute = path.resolve(base, ...safeArchiveRelative(relative, label).split('/'));
  if (!absolute.startsWith(`${base}${path.sep}`)) throw invalidArchive(`${label}超出允许目录`);
  return absolute;
}

export async function collectFiles(rootDir, prefix) {
  const out = [];
  const items = await readdir(rootDir, { withFileTypes: true });
  for (const item of items) {
    const absolute = path.join(rootDir, item.name);
    const relative = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) out.push(...await collectFiles(absolute, relative));
    else out.push({ name: relative, absolute });
  }
  return out;
}

export async function withArchiveTransfer(work) {
  const directory = await mkdtemp(path.join(DATA_ROOT, '.archive-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      .catch(error => console.error('无法清理压缩包临时目录：', error.message));
  }
}

export async function withUploadedArchive(req, work) {
  return withArchiveTransfer(async directory => {
    const filename = path.join(directory, 'upload.zip');
    const type = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
    if (type === 'application/zip' || type === 'application/octet-stream') {
      const limit = () => httpError(413, 'request.tooLarge', '请求内容超过大小限制');
      if (Number(req.headers['content-length']) > MAX_ARCHIVE_BYTES) throw limit();
      let size = 0;
      await pipeline(req, new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          if (size > MAX_ARCHIVE_BYTES) callback(limit());
          else callback(null, chunk);
        },
      }), createWriteStream(filename, { flags: 'wx' }));
    } else {
      // Compatible with older Layerive clients.
      const input = await body(req, 512 * 1024 * 1024);
      const encoded = String(input.data || '').replace(/^data:[^;]+;base64,/, '');
      if (!encoded) throw invalidArchive('请提供 ZIP 文件');
      await writeFile(filename, Buffer.from(encoded, 'base64'));
    }
    const archive = await openArchive(filename);
    try { return await work(archive, directory); }
    finally { await archive.close(); }
  });
}

export async function streamZipResponse(res, entries, filename, downloadName) {
  await writeArchive(filename, entries);
  const { size } = await stat(filename);
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="' + downloadName + '"',
    'Content-Length': size,
  });
  await pipeline(createReadStream(filename), res);
}

function backupAssets(database, projectsRoot, galleryRoot, workflowsRoot) {
  const assets = new Map();
  const required = (root, prefix, relative, length) => {
    const normalized = safeArchiveRelative(relative);
    const filename = archivePathWithin(root, normalized);
    let file;
    try { file = statSync(filename); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!file?.isFile() || (length != null && file.size !== length)) {
      throw httpError(400, 'archive.missingAsset', '完整备份中的图片缺失或大小不一致');
    }
    const name = prefix + normalized;
    assets.set(name, { name, absolute: filename, expectedSize: file.size });
  };
  for (const { id } of database.prepare('SELECT id FROM projects').iterate()) {
    if (safeArchiveRelative(id) !== id || id.includes('/')) throw invalidArchive('项目 ID 无效');
  }
  for (const image of database.prepare('SELECT project_id, file_path, file_size, source_type FROM images').iterate()) {
    const root = archivePathWithin(projectsRoot, image.project_id);
    required(root, 'data/projects/' + image.project_id + '/', image.file_path, image.file_size);
    if (image.source_type === 'vector') {
      const relative = image.file_path + '.svg';
      required(root, 'data/projects/' + image.project_id + '/', relative);
      const vector = archivePathWithin(root, relative);
      if (statSync(vector).size > 5_000_000) throw invalidArchive('SVG 文件过大');
      validateVector(readFileSync(vector, 'utf8'));
    }
  }
  const hasGallery = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gallery_entries'").get();
  if (hasGallery) {
    for (const { image_path } of database.prepare('SELECT image_path FROM gallery_entries WHERE image_path IS NOT NULL').iterate()) {
      required(galleryRoot, 'data/gallery/', image_path);
    }
  }
  verifyWorkflowAssets(database, workflowsRoot, required);
  return [...assets.values()];
}

export function backupArchiveEntries(directory) {
  const snapshot = path.join(directory, 'app.db');
  db.prepare('VACUUM INTO ?').run(snapshot);
  const database = new DatabaseSync(snapshot, { readOnly: true });
  let assets;
  try { assets = backupAssets(database, PROJECTS_ROOT, GALLERY_ROOT, flowRoot); }
  finally { database.close(); }
  const entries = [
    { name: 'pixelflow-backup.json', data: Buffer.from(JSON.stringify({ format: 'pixelflow-backup', version: 1, exportedAt: now() }), 'utf8') },
    { name: 'data/app.db', absolute: snapshot },
  ];
  if (existsSync(MODELS_CONFIG_PATH)) entries.push({ name: 'config/models.json', data: readFileSync(MODELS_CONFIG_PATH) });
  return [...entries, ...assets];
}

export async function stageBackup(entries, staging) {
  if (!entries.has('data/app.db')) throw httpError(400, 'restore.missingDb', '备份包缺少 data/app.db，不是有效的完整备份');
  const marker = await entries.text('pixelflow-backup.json', 1 * 1024 * 1024);
  if (marker !== null) {
    let manifest;
    try { manifest = JSON.parse(marker); }
    catch { throw invalidArchive('备份清单无法解析'); }
    if (manifest?.format !== 'pixelflow-backup') throw invalidArchive('备份清单格式无效');
  }
  const stamp = now().replace(/[:.]/g, '-');
  const stagedData = path.join(staging, 'data');
  const stagedProjects = path.join(stagedData, 'projects');
  const stagedGallery = path.join(stagedData, 'gallery');
  const stagedFlows = path.join(stagedData, 'workflows');
  mkdirSync(stagedFlows, { recursive: true });
  const stagedConfig = path.join(staging, 'config');
  const stagedDb = path.join(stagedData, 'app.db');
  mkdirSync(stagedProjects, { recursive: true });
  mkdirSync(stagedGallery, { recursive: true });
  try {
    for (const name of entries.keys()) {
      if (name === 'pixelflow-backup.json') continue;
      if (name === 'data/app.db') {
        await entries.extract(name, stagedDb);
        continue;
      }
      const root = name.startsWith('data/projects/') ? stagedProjects
        : name.startsWith('data/workflows/') ? stagedFlows
        : name.startsWith('data/gallery/') ? stagedGallery
          : name.startsWith('config/') ? stagedConfig : null;
      if (!root) throw invalidArchive('备份包含未知条目');
      const prefix = root === stagedFlows ? 'data/workflows/' : name.startsWith('data/projects/') ? 'data/projects/'
        : name.startsWith('data/gallery/') ? 'data/gallery/' : 'config/';
      const relative = safeArchiveRelative(name.slice(prefix.length), '备份文件路径');
      const absolute = archivePathWithin(root, relative, '备份文件路径');
      mkdirSync(path.dirname(absolute), { recursive: true });
      await entries.extract(name, absolute);
    }
    const validator = new DatabaseSync(stagedDb, { readOnly: true });
    try {
      const integrity = validator.prepare('PRAGMA integrity_check').get()?.integrity_check;
      if (integrity !== 'ok') throw invalidArchive('备份数据库完整性校验失败');
      const found = new Set(validator.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
      for (const [table, requiredColumns] of Object.entries({ ...BACKUP_REQUIRED_SCHEMA, ...BACKUP_OPTIONAL_SCHEMA })) {
        const optional = Object.hasOwn(BACKUP_OPTIONAL_SCHEMA, table);
        if (!found.has(table) && optional) continue;
        if (!found.has(table)) throw invalidArchive(`备份数据库缺少必要数据表：${table}`);
        const columns = new Set(validator.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
        const missing = requiredColumns.filter((column) => !columns.has(column));
        if (missing.length) throw invalidArchive(`备份数据库表 ${table} 缺少必要字段：${missing.join('、')}`);
      }
      if (validator.prepare('PRAGMA foreign_key_check').all().length) throw invalidArchive('备份数据库外键关系不完整');
      backupAssets(validator, stagedProjects, stagedGallery, stagedFlows);
    } finally { validator.close(); }
    const stagedModels = path.join(stagedConfig, 'models.json');
    if (existsSync(stagedModels)) {
      const config = JSON.parse(await readFile(stagedModels, 'utf8'));
      if (!Array.isArray(config?.models) || config.models.some(model => !model || typeof model.id !== 'string')) {
        throw invalidArchive('备份中的模型配置无效');
      }
    }
  } catch (error) {
    if (error.status) throw error;
    throw invalidArchive(`备份校验失败：${error.message || '文件损坏'}`);
  }

  return { stagedDb, stagedProjects, stagedGallery, stagedFlows, stagedConfig, stamp };
}

export function installBackup({ stagedDb, stagedProjects, stagedGallery, stagedFlows, stagedConfig, stamp }) {
  // Checkpoint before taking the rollback copy so it includes recent writes.
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const safety = path.join(DATA_ROOT, 'backups', stamp);
  mkdirSync(safety, { recursive: true });
  try {
    if (existsSync(path.join(DATA_ROOT, 'app.db'))) cpSync(path.join(DATA_ROOT, 'app.db'), path.join(safety, 'app.db'));
    if (existsSync(PROJECTS_ROOT)) cpSync(PROJECTS_ROOT, path.join(safety, 'projects'), { recursive: true });
    if (existsSync(GALLERY_ROOT)) cpSync(GALLERY_ROOT, path.join(safety, 'gallery'), { recursive: true });
    if (existsSync(flowRoot)) cpSync(flowRoot, path.join(safety, 'workflows'), { recursive: true });
    if (existsSync(MODELS_CONFIG_PATH)) cpSync(MODELS_CONFIG_PATH, path.join(safety, 'models.json'));
  } catch (error) {
    throw httpError(500, 'restore.safetyBackupFailed', `无法创建恢复前安全备份：${error.message}`, { message: error.message });
  }

  closeDatabase();
  try {
    rmSync(path.join(DATA_ROOT, 'app.db-wal'), { force: true });
    rmSync(path.join(DATA_ROOT, 'app.db-shm'), { force: true });
    rmSync(path.join(DATA_ROOT, 'app.db'), { force: true });
    rmSync(PROJECTS_ROOT, { recursive: true, force: true });
    rmSync(GALLERY_ROOT, { recursive: true, force: true });
    rmSync(flowRoot, { recursive: true, force: true });
    rmSync(MODELS_CONFIG_PATH, { force: true });
    cpSync(stagedDb, path.join(DATA_ROOT, 'app.db'));
    cpSync(stagedProjects, PROJECTS_ROOT, { recursive: true });
    cpSync(stagedGallery, GALLERY_ROOT, { recursive: true });
    cpSync(stagedFlows, flowRoot, { recursive: true });
    if (existsSync(path.join(stagedConfig, 'models.json'))) {
      mkdirSync(path.dirname(MODELS_CONFIG_PATH), { recursive: true });
      cpSync(path.join(stagedConfig, 'models.json'), MODELS_CONFIG_PATH);
    }
  } catch (error) {
    // The old data stays available in the safety snapshot even if a late local
    // filesystem failure occurs. Put it back before reporting the failure.
    try {
      rmSync(path.join(DATA_ROOT, 'app.db'), { force: true });
      rmSync(PROJECTS_ROOT, { recursive: true, force: true });
      rmSync(GALLERY_ROOT, { recursive: true, force: true });
      rmSync(flowRoot, { recursive: true, force: true });
      rmSync(MODELS_CONFIG_PATH, { force: true });
      if (existsSync(path.join(safety, 'app.db'))) cpSync(path.join(safety, 'app.db'), path.join(DATA_ROOT, 'app.db'));
      if (existsSync(path.join(safety, 'projects'))) cpSync(path.join(safety, 'projects'), PROJECTS_ROOT, { recursive: true });
      if (existsSync(path.join(safety, 'gallery'))) cpSync(path.join(safety, 'gallery'), GALLERY_ROOT, { recursive: true });
      if (existsSync(path.join(safety, 'workflows'))) cpSync(path.join(safety, 'workflows'), flowRoot, { recursive: true });
      if (existsSync(path.join(safety, 'models.json'))) { mkdirSync(path.dirname(MODELS_CONFIG_PATH), { recursive: true }); cpSync(path.join(safety, 'models.json'), MODELS_CONFIG_PATH); }
    } catch { /* the safety copy is retained for manual recovery */ }
    throw Object.assign(httpError(500, 'restore.writeFailed', `恢复写入失败，已尝试回滚到安全备份：${error.message}`, { message: error.message }), { restartRequired: true });
  }
  return { safetyBackup: path.relative(DATA_ROOT, safety) };
}
