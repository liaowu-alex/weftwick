import { randomUUID } from 'node:crypto'
import { audit, transaction } from './store.mjs'
import { slidePages } from '../src/slide-diff.ts'

const kinds = ['ppt', 'doc', 'report', 'plan', 'sheet']

// All relations, including editor and author references, stay within one workspace.
// The version rows are append-only. Sharing and comments do not alter their contents.
export function initOffice(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS office_files (
      wid TEXT NOT NULL, id TEXT NOT NULL, owner_id TEXT NOT NULL, kind TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(version > 0), updated_at INTEGER NOT NULL,
      PRIMARY KEY(wid, id), FOREIGN KEY(wid, owner_id) REFERENCES users(wid, id)
    );
    CREATE TABLE IF NOT EXISTS office_versions (
      wid TEXT NOT NULL, file_id TEXT NOT NULL, version INTEGER NOT NULL,
      title TEXT NOT NULL, content TEXT NOT NULL, brief TEXT NOT NULL, source TEXT NOT NULL,
      author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(wid, file_id, version),
      FOREIGN KEY(wid, file_id) REFERENCES office_files(wid, id),
      FOREIGN KEY(wid, author_id) REFERENCES users(wid, id)
    );
    CREATE TABLE IF NOT EXISTS office_editors (
      wid TEXT NOT NULL, file_id TEXT NOT NULL, member_id TEXT NOT NULL,
      PRIMARY KEY(wid, file_id, member_id),
      FOREIGN KEY(wid, file_id) REFERENCES office_files(wid, id),
      FOREIGN KEY(wid, member_id) REFERENCES users(wid, id)
    );
    CREATE TABLE IF NOT EXISTS office_comments (
      wid TEXT NOT NULL, file_id TEXT NOT NULL, version INTEGER NOT NULL,
      author_id TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL,
      FOREIGN KEY(wid, file_id, version) REFERENCES office_versions(wid, file_id, version),
      FOREIGN KEY(wid, author_id) REFERENCES users(wid, id)
    );
    CREATE INDEX IF NOT EXISTS office_feed ON office_files(wid, updated_at DESC);
    CREATE INDEX IF NOT EXISTS office_threads ON office_comments(wid, file_id, created_at);
  `)
  // Upgrade previously unaddressed comments in place. Legacy records never
  // generate alerts. A notification is tied to a UUID, not SQLite's rowid.
  const columns = db.prepare('PRAGMA table_info(office_comments)').all().map(c => c.name)
  if (!columns.includes('id')) db.exec('ALTER TABLE office_comments ADD COLUMN id TEXT')
  if (!columns.includes('page')) db.exec('ALTER TABLE office_comments ADD COLUMN page INTEGER CHECK(page > 0)')
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS office_comment_ids ON office_comments(wid, id);
    CREATE TABLE IF NOT EXISTS office_mentions (
      wid TEXT NOT NULL, comment_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(wid, comment_id),
      FOREIGN KEY(wid, comment_id) REFERENCES office_comments(wid, id),
      FOREIGN KEY(wid, recipient_id) REFERENCES users(wid, id)
    );
    CREATE INDEX IF NOT EXISTS office_inbox ON office_mentions(wid, recipient_id, revoked, is_read);
    CREATE TABLE IF NOT EXISTS office_replies (
      wid TEXT NOT NULL, reply_id TEXT NOT NULL, parent_id TEXT NOT NULL,
      PRIMARY KEY(wid, reply_id), UNIQUE(wid, parent_id, reply_id),
      CHECK(reply_id <> parent_id),
      FOREIGN KEY(wid, reply_id) REFERENCES office_comments(wid, id),
      FOREIGN KEY(wid, parent_id) REFERENCES office_comments(wid, id)
    );
    CREATE TABLE IF NOT EXISTS office_resolutions (
      wid TEXT NOT NULL, parent_id TEXT NOT NULL, reply_id TEXT NOT NULL,
      author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(wid, parent_id),
      FOREIGN KEY(wid, parent_id, reply_id) REFERENCES office_replies(wid, parent_id, reply_id),
      FOREIGN KEY(wid, author_id) REFERENCES users(wid, id)
    );
    CREATE TABLE IF NOT EXISTS office_resolution_notices (
      wid TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)),
      PRIMARY KEY(wid, id), UNIQUE(wid, parent_id),
      FOREIGN KEY(wid, parent_id) REFERENCES office_resolutions(wid, parent_id)
    );
  `)
}

const visible = `
  SELECT f.id, v.title, f.kind, f.owner_id AS ownerId, f.version, f.updated_at AS updatedAt,
    (SELECT json_group_array(member_id) FROM office_editors WHERE wid=f.wid AND file_id=f.id) AS editors
  FROM office_files f JOIN office_versions v
    ON v.wid=f.wid AND v.file_id=f.id AND v.version=f.version
  WHERE f.wid=? AND (f.owner_id=? OR EXISTS (
    SELECT 1 FROM office_editors WHERE wid=f.wid AND file_id=f.id AND member_id=?
  ))`
const summary = row => ({ ...row, editors: JSON.parse(row.editors) })

// Check the live grant for reads as well as acknowledgements. Use the title
// on the reviewed revision, even if the document has since been renamed.
const messageSource = `
  FROM office_mentions m
  JOIN office_comments c ON c.wid=m.wid AND c.id=m.comment_id
  JOIN office_files f ON f.wid=c.wid AND f.id=c.file_id`
const activeGrant = `
  WHERE m.wid=? AND m.recipient_id=? AND m.revoked=0 AND (f.owner_id=m.recipient_id OR EXISTS (
    SELECT 1 FROM office_editors WHERE wid=f.wid AND file_id=f.id AND member_id=m.recipient_id
  ))`
const addressed = `${messageSource}
  JOIN office_versions v ON v.wid=c.wid AND v.file_id=c.file_id AND v.version=c.version
  LEFT JOIN office_replies r ON r.wid=c.wid AND r.reply_id=c.id
  LEFT JOIN office_comments parent ON parent.wid=r.wid AND parent.id=r.parent_id
  ${activeGrant}`

// Resolve targets the reply author through the original mention. Revoking
// that grant retires both alerts even if the editor is later added back.
const confirmations = `${messageSource}
  JOIN office_resolution_notices n ON n.wid=c.wid AND n.parent_id=c.id
  JOIN office_resolutions x ON x.wid=n.wid AND x.parent_id=n.parent_id
  JOIN office_comments answer ON answer.wid=x.wid AND answer.id=x.reply_id
    AND answer.file_id=c.file_id AND answer.author_id=m.recipient_id
  JOIN office_versions v ON v.wid=c.wid AND v.file_id=c.file_id AND v.version=answer.version
  ${activeGrant}`

export function officeApi(db, { ApiError, draftOffice, exportOffice }) {
  function check(ok, status, message) {
    if (!ok) throw new ApiError(status, message)
  }

  function text(value, label, max, required = false) {
    check(typeof value === 'string' && value.length <= max && !value.includes('\0'), 400, label + '格式有误，最多 ' + max + ' 个字符')
    if (required) check(value.trim(), 400, label + '不能为空')
    return value
  }

  function metadata(body) {
    check(kinds.includes(body.kind), 400, '文件类型无效')
    return {
      kind: body.kind,
      title: text(body.title, '标题', 120, true).trim(),
      brief: text(body.brief ?? '', '要求', 1200),
      source: text(body.source ?? '', '参考资料', 20000),
    }
  }

  function head(user, id) {
    const row = db.prepare(visible + ' AND f.id=?').get(user.wid, user.id, user.id, text(id, '文件编号', 64, true))
    check(row, 404, '未找到文件或没有权限')
    return summary(row)
  }

  function read(user, id) {
    const file = head(user, id)
    const history = db.prepare(`SELECT version,title,content,source,brief,author_id AS authorId,created_at AS createdAt
      FROM office_versions WHERE wid=? AND file_id=? ORDER BY version DESC`).all(user.wid, id)
    // Roots retain their original version and page. A reply references the
    // revision offered for review, even after a newer revision is saved.
    const rows = db.prepare(`SELECT c.version,c.text,c.author_id AS authorId,c.created_at AS createdAt,
      c.page,c.id,m.recipient_id AS recipientId,r.parent_id AS parentId,
      x.author_id AS resolvedBy,x.created_at AS resolvedAt FROM office_comments c
      LEFT JOIN office_mentions m ON m.wid=c.wid AND m.comment_id=c.id
      LEFT JOIN office_replies r ON r.wid=c.wid AND r.reply_id=c.id
      LEFT JOIN office_resolutions x ON x.wid=r.wid AND x.parent_id=r.parent_id AND x.reply_id=r.reply_id
      WHERE c.wid=? AND c.file_id=? ORDER BY r.parent_id IS NOT NULL,c.created_at,c.rowid`).all(user.wid, id)
    const comments = []
    const roots = new Map()
    for (const { page, id, recipientId, parentId, resolvedBy, resolvedAt, ...note } of rows) {
      if (parentId === null) {
        const root = { ...note, ...(page !== null && { page }), ...(recipientId !== null && { id, recipientId }) }
        if (id) roots.set(id, root)
        comments.push(root)
      } else {
        const root = roots.get(parentId)
        if (!root) continue
        const replies = root.replies ??= []
        replies.push({ ...note, id, recipientId })
        if (resolvedBy) root.resolution = { authorId: resolvedBy, version: note.version, replyId: id, createdAt: resolvedAt }
      }
    }
    const { content, brief, source } = history[0]
    return { ...file, content, brief, source, history, comments }
  }

  function requireVersion(version) {
    check(Number.isSafeInteger(version) && version > 0, 400, '请提供有效的文件版本号')
  }

  function checkCurrent(file, version) {
    requireVersion(version)
    check(file.version === version, 409, '已有更新，请先保留本地改动，再读取最新版本')
  }

  function storedVersion(user, { id, version }, file = head(user, id)) {
    requireVersion(version)
    const row = db.prepare('SELECT title,content FROM office_versions WHERE wid=? AND file_id=? AND version=?')
      .get(user.wid, id, version)
    check(row, 404, '未找到该版本')
    return { ...row, kind: file.kind }
  }

  // All mutations and reads of multiple rows run under the caller's transaction.
  function save(user, body) {
    const { wid, id: actor } = user
    const { title, kind, brief, source } = metadata(body)
    const content = text(body.content, '正文', 20000, true)
    const now = Date.now()
    let id = body.id, version = 1
    if (id === undefined) {
      check(body.version === undefined, 400, '新建文件时不应包含版本号')
      id = randomUUID()
      db.prepare('INSERT INTO office_files(wid,id,owner_id,kind,version,updated_at) VALUES(?,?,?,?,?,?)')
        .run(wid, id, actor, kind, version, now)
    } else {
      const current = head(user, id)
      checkCurrent(current, body.version)
      check(current.kind === kind, 400, '请另存为新文件以更改文件类型')
      version = current.version + 1
      db.prepare('UPDATE office_files SET version=?,updated_at=? WHERE wid=? AND id=?')
        .run(version, now, wid, id)
    }
    db.prepare(`INSERT INTO office_versions(wid,file_id,version,title,content,brief,source,author_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(wid, id, version, title, content, brief, source, actor, now)
    audit(db, user, version === 1 ? '创建办公文件' : '保存办公版本', id + ' · v' + version)
    return read(user, id)
  }

  function share(user, { id, version, editors }) {
    const current = head(user, id)
    check(current.ownerId === user.id, 403, '仅文件拥有者可更改共享范围')
    checkCurrent(current, version)
    check(Array.isArray(editors) && editors.length === new Set(editors).size, 400, '请选择有效的协作者')
    const member = db.prepare('SELECT 1 FROM users WHERE wid=? AND id=?')
    for (const editor of editors) {
      check(typeof editor === 'string' && editor !== user.id && member.get(user.wid, editor),
        400, '只能选择当前工作区内的其他成员')
    }
    db.prepare('DELETE FROM office_editors WHERE wid=? AND file_id=?').run(user.wid, id)
    const grant = db.prepare('INSERT INTO office_editors(wid,file_id,member_id) VALUES(?,?,?)')
    for (const editor of editors) grant.run(user.wid, id, editor)
    const added = editors.filter(x => !current.editors.includes(x))
    const removed = current.editors.filter(x => !editors.includes(x))
    // Keep the historical annotation, but a later grant must not resurrect alerts.
    const retire = db.prepare(`UPDATE office_mentions SET revoked=1 WHERE wid=? AND recipient_id=?
      AND comment_id IN (SELECT id FROM office_comments WHERE wid=? AND file_id=? AND id IS NOT NULL)`)
    for (const editor of removed) retire.run(user.wid, editor, user.wid, id)
    audit(db, user, '更新文件协作者', id + ' · v' + version + ' · 加入 ' + (added.join(',') || '无') +
      ' · 移除 ' + (removed.join(',') || '无'))
    db.prepare('UPDATE office_files SET updated_at=? WHERE wid=? AND id=?').run(Date.now(), user.wid, id)
    return read(user, id)
  }

  function comment(user, body) {
    const { id, version, recipientId, page } = body
    const file = head(user, id)
    const revision = storedVersion(user, body, file)
    if (page !== undefined) {
      check(file.kind === 'ppt' && Number.isSafeInteger(page) && page > 0 && page <= slidePages(revision.content).length,
        400, '请选择该版本中存在的幻灯片')
    }
    if (recipientId !== undefined) {
      check(recipientId !== user.id && (recipientId === file.ownerId || file.editors.includes(recipientId)),
        400, '只能提醒当前有权查看文件的其他协作者')
    }
    return addMessage(user, file, version, body.text, page, recipientId)
  }

  function addMessage(user, { id }, version, value, page, recipientId, parentId) {
    const note = text(value, parentId ? '回复' : '评论', 1200, true).trim()
    const now = Date.now()
    const commentId = randomUUID()
    db.prepare('INSERT INTO office_comments(wid,file_id,version,author_id,text,created_at,id,page) VALUES(?,?,?,?,?,?,?,?)')
      .run(user.wid, id, version, user.id, note, now, commentId, page ?? null)
    if (parentId) {
      db.prepare('INSERT INTO office_replies(wid,reply_id,parent_id) VALUES(?,?,?)')
        .run(user.wid, commentId, parentId)
    }
    if (recipientId !== undefined) {
      db.prepare('INSERT INTO office_mentions(wid,comment_id,recipient_id) VALUES(?,?,?)')
        .run(user.wid, commentId, recipientId)
    }
    db.prepare('UPDATE office_files SET updated_at=? WHERE wid=? AND id=?').run(now, user.wid, id)
    audit(db, user, parentId ? '回复办公评论' : '评论办公文件', id + ' · v' + version + (parentId ? ' · ' + parentId : ''))
    return read(user, id)
  }

  function thread(user, { id, version, commentId, action }) {
    const file = head(user, id)
    const parent = db.prepare(`SELECT c.author_id AS authorId,c.page,m.recipient_id AS recipientId,
      m.revoked,x.reply_id AS resolved FROM office_comments c
      JOIN office_mentions m ON m.wid=c.wid AND m.comment_id=c.id
      LEFT JOIN office_replies r ON r.wid=c.wid AND r.reply_id=c.id
      LEFT JOIN office_resolutions x ON x.wid=c.wid AND x.parent_id=c.id
      WHERE c.wid=? AND c.file_id=? AND c.id=? AND r.reply_id IS NULL`)
      .get(user.wid, id, text(commentId, '评论编号', 64, true))
    check(parent, 404, '未找到原评论')
    if (action === 'reply') {
      check(parent.recipientId === user.id && !parent.revoked, 403, '仅原提醒接收人可以回复')
      check(parent.authorId === file.ownerId || file.editors.includes(parent.authorId), 403, '原评论作者已不在协作范围')
    } else {
      check(parent.authorId === user.id, 403, '仅原评论作者可以确认解决')
    }
    checkCurrent(file, version)
    check(!parent.resolved, 409, '评论已解决，请刷新查看')
    return { file, parent }
  }

  function reply(user, body) {
    const { file, parent } = thread(user, body)
    return addMessage(user, file, file.version, body.text, parent.page, parent.authorId, body.commentId)
  }

  function resolveComment(user, body) {
    const { file, parent } = thread(user, body)
    const { commentId, replyId } = body
    text(replyId, '回复编号', 64, true)
    const latest = db.prepare(`SELECT c.id,c.version,c.author_id AS responder,m.revoked FROM office_replies r
      JOIN office_comments c ON c.wid=r.wid AND c.id=r.reply_id
      JOIN office_mentions m ON m.wid=c.wid AND m.comment_id=c.id
      WHERE r.wid=? AND r.parent_id=? AND c.file_id=? ORDER BY c.created_at DESC,c.rowid DESC LIMIT 1`)
      .get(user.wid, commentId, file.id)
    check(latest && !latest.revoked && latest.id === replyId && latest.version === file.version,
      409, '请核对最新回复和稿件后再确认')
    const now = Date.now()
    db.prepare('INSERT INTO office_resolutions(wid,parent_id,reply_id,author_id,created_at) VALUES(?,?,?,?,?)')
      .run(user.wid, commentId, replyId, user.id, now)
    // Only new resolutions create a notice. Never replay older confirmations
    // on schema upgrade or turn an acknowledgement into another comment.
    if (!parent.revoked && latest.responder === parent.recipientId && latest.responder !== user.id &&
        (latest.responder === file.ownerId || file.editors.includes(latest.responder))) {
      db.prepare('INSERT INTO office_resolution_notices(wid,id,parent_id) VALUES(?,?,?)')
        .run(user.wid, randomUUID(), commentId)
    }
    db.prepare('UPDATE office_files SET updated_at=? WHERE wid=? AND id=?').run(now, user.wid, file.id)
    audit(db, user, '解决办公评论', file.id + ' · v' + file.version + ' · ' + commentId + ' · ' + replyId)
    return read(user, file.id)
  }

  function inbox(user, { viewerId }) {
    check(viewerId === undefined || viewerId === user.id, 403, '账号已切换，请刷新工作区')
    const rows = db.prepare(`WITH feed AS (
      SELECT c.id,c.file_id AS fileId,v.title,c.version,c.author_id AS authorId,
        c.page,c.text,c.created_at AS createdAt,m.is_read AS isRead,
        r.parent_id AS parentId,parent.version AS parentVersion,NULL AS replyId,c.rowid AS seq
        ${addressed}
      UNION ALL
      SELECT n.id,c.file_id,v.title,answer.version,x.author_id,
        c.page,'该评论已解决，无需进一步修改。',x.created_at,n.is_read,
        c.id,c.version,x.reply_id,n.rowid
        ${confirmations}
    ) SELECT *,SUM(1-isRead) OVER () AS unread FROM feed
      ORDER BY isRead,createdAt DESC,(replyId IS NOT NULL) DESC,seq DESC LIMIT 50`)
      .all(user.wid, user.id, user.wid, user.id)
    return {
      unread: rows[0]?.unread ?? 0,
      items: rows.map(({ unread, seq, isRead, page, parentId, parentVersion, replyId, ...note }) => ({
        ...note, ...(page !== null && { page }), read: Boolean(isRead),
        ...(parentId !== null && { parentId, parentVersion }),
        ...(replyId !== null && { kind: 'resolution', replyId }),
      })),
    }
  }

  function markRead(user, { id, replyId }) {
    if (replyId !== undefined) {
      const found = [id, replyId].every(key => typeof key === 'string' && key.length <= 64 && !key.includes('\0')) &&
        db.prepare(`SELECT 1 ${confirmations} AND n.id=? AND x.reply_id=?`).get(user.wid, user.id, id, replyId)
      check(found, 404, '提醒不存在或已失效')
      db.prepare('UPDATE office_resolution_notices SET is_read=1 WHERE wid=? AND id=?').run(user.wid, id)
      return { ok: true }
    }
    text(id, '提醒编号', 64, true)
    const found = db.prepare(`SELECT 1 ${addressed} AND c.id=?`).get(user.wid, user.id, id)
    check(found, 404, '提醒不存在或已失效')
    db.prepare('UPDATE office_mentions SET is_read=1 WHERE wid=? AND recipient_id=? AND comment_id=?')
      .run(user.wid, user.id, id)
    return { ok: true }
  }

  function draft(user, body, preview) {
    const input = metadata(body)
    input.previous = text(body.previous ?? '', '待修改内容', 20000)
    if (body.section !== undefined) {
      check(Number.isSafeInteger(body.section) && body.section >= 0, 400, '请选择要修改的章节')
      input.section = body.section
    }
    return preview(user, async () => {
      const content = await draftOffice(input)
      if (typeof content !== 'string' || !content.trim() || content.length > 20000 || content.includes('\0')) {
        throw Object.assign(Error('草稿为空或超出长度限制，请调整生成要求'), { code: 'PRD_UNAVAILABLE' })
      }
      return { content }
    }, current => audit(db, current, '生成办公预览', input.kind))
  }

  async function download(user, body, currentUser) {
    const input = storedVersion(user, body)
    let file
    try {
      file = await exportOffice(input)
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        throw new ApiError(422, '文件格式或内容不适合导出，请检查正文和表格结构')
      }
      throw error
    }
    // Rendering can outlive a session or a sharing grant. Check both again before returning any bytes.
    return transaction(db, () => {
      const current = currentUser()
      check(current.id === user.id && current.wid === user.wid, 401, '登录已失效，请重新登录')
      head(current, body.id)
      audit(db, current, '导出办公文件', body.id + ' · v' + body.version)
      return file
    })
  }

  return function handle(user, body, { preview, currentUser }) {
    if (body.action === 'inbox') return inbox(user, body)
    if (body.action === 'draft') return draft(user, body, preview)
    if (body.action === 'export') return download(user, body, currentUser)
    if (body.action === 'list') {
      const rows = db.prepare(visible + ' ORDER BY f.updated_at DESC, f.rowid DESC').all(user.wid, user.id, user.id)
      return { items: rows.map(summary) }
    }
    return transaction(db, () => {
      switch (body.action) {
        case 'read': return read(user, body.id)
        case 'save': return save(user, body)
        case 'share': return share(user, body)
        case 'comment': return comment(user, body)
        case 'reply': return reply(user, body)
        case 'resolve': return resolveComment(user, body)
        case 'markRead': return markRead(user, body)
        default: throw new ApiError(400, '未知的办公操作')
      }
    })
  }
}
