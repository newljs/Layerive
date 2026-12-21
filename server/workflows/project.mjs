import { copyFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { db, PROJECTS_ROOT, ensureProjectDirs, uid, now } from '../db.mjs';
import { httpError } from '../http-request.mjs';
import { readModels } from '../models.mjs';
import { validateVector } from '../vector.mjs';
import { assetPath, validId } from './storage.mjs';

// Keep copies independent from history. Publish the complete selection in one transaction.
export async function saveResults(run, input, services) {
  const { index, projectId, name } = input ?? {};
  const items = run.items.filter((item, i) => item.status === 'done' && (index === 'all' || i === index));
  if (
    !items.length ||
    (projectId ? !validId(projectId) : typeof name !== 'string' || !name.trim() || name.length > 80)
  )
    throw httpError(400, 'workflow.invalid', '请检查项目和结果');
  const id = projectId || uid();
  if (projectId) services.projectOrThrow(id);
  ensureProjectDirs(id);
  const copies = [],
    cleanup = [];
  try {
    for (const item of items) {
      const files = item.files.at(-1);
      const ext = ['png', 'jpeg', 'webp'].find((k) => files[k]);
      const source = assetPath(run, files[ext]);
      const meta = await sharp(await readFile(source)).metadata();
      if (meta.format !== ext) throw httpError(422, 'image.unreadable', '结果不可用');
      const image = uid(),
        version = uid();
      const relative = 'generated/' + image + '.' + ext;
      const dest = path.join(PROJECTS_ROOT, id, relative);
      cleanup.push(dest);
      await copyFile(source, dest);
      if (files.svg) {
        const svg = assetPath(run, files.svg);
        validateVector(await readFile(svg, 'utf8'));
        cleanup.push(dest + '.svg');
        await copyFile(svg, dest + '.svg');
      }
      copies.push({ image, version, relative, ext, meta, vector: !!files.svg, bytes: files[ext].size });
    }
    if (services.restoring()) throw httpError(409, 'workflow.busy', '正在恢复');
    if (projectId) services.projectOrThrow(id);
    const stamp = now();
    db.exec('BEGIN');
    try {
      if (!projectId) {
        db.prepare(
          "INSERT INTO projects (id,name,description,default_model_id,draft_json,created_at,updated_at) VALUES (?,?,'',?,'{}',?,?)",
        ).run(id, name.trim(), readModels().active_model || null, stamp, stamp);
        db.prepare("INSERT INTO messages VALUES (?,?,'system','project_created',?,?)").run(
          uid(),
          id,
          JSON.stringify({ code: 'msg.projectCreated', text: '项目已创建，可以开始第一轮创作。' }),
          stamp,
        );
      }
      let number = db
        .prepare('SELECT COALESCE(MAX(version_number),0) AS n FROM image_versions WHERE project_id=?')
        .get(id).n;
      for (const c of copies) {
        db.prepare(
          "INSERT INTO image_versions (id,project_id,version_number,operation_type,selected_image_id,status,created_at) VALUES (?,?,?,?,?,'success',?)",
        ).run(c.version, id, ++number, c.vector ? 'vectorize' : 'upload', c.image, stamp);
        db.prepare(
          'INSERT INTO images (id,project_id,version_id,source_type,file_path,mime_type,width,height,file_size,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        ).run(
          c.image,
          id,
          c.version,
          c.vector ? 'vector' : 'upload',
          c.relative,
          'image/' + c.ext,
          c.meta.width,
          c.meta.height,
          c.bytes,
          stamp,
        );
      }
      const first = copies[0];
      db.prepare(
        'UPDATE projects SET cover_image_id=COALESCE(cover_image_id,?),current_image_id=COALESCE(current_image_id,?),current_version_id=CASE WHEN current_image_id IS NULL THEN ? ELSE current_version_id END,updated_at=? WHERE id=?',
      ).run(first.image, first.image, first.version, stamp, id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { projectId: id, count: copies.length };
  } catch (error) {
    await Promise.allSettled(cleanup.map((file) => rm(file, { force: true })));
    if (!projectId) await rm(path.join(PROJECTS_ROOT, id), { recursive: true, force: true });
    throw error;
  }
}
