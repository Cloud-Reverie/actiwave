import { Controller, Get, Head, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { storage } from '../../infra/storage';
import { Public } from '../../common/decorators/public.decorator';

/** 现有公开文件策略:URL可公开读取。随机key不构成鉴权;私有媒体ACL另行设计。 */
@Public()
@Controller('files')
export class FilesController {
  // 显式HEAD先注册,Fastify随后注册GET时不会再添加自动HEAD路由。
  @Head('*')
  head(@Req() req: FastifyRequest, @Res() res: FastifyReply, @Param('*') key: string) { return this.send(req, res, key, true); }
  @Get('*')
  serve(@Req() req: FastifyRequest, @Res() res: FastifyReply, @Param('*') key: string) { return this.send(req, res, key, false); }

  private async send(req: FastifyRequest, res: FastifyReply, key: string, head: boolean) {
    if (!key || key.includes('..') || key.includes('\\') || key.includes('\0')) return res.code(400).send({ message: '非法路径' });
    let file;
    try { file = await storage.stat(key); } catch { return res.code(404).send({ message: '文件不存在' }); }
    const modified = new Date(Math.floor(file.mtimeMs / 1000) * 1000).toUTCString();
    const configured = Number(process.env.FILE_CACHE_MAX_AGE ?? 86400);
    const maxAge = Number.isFinite(configured) ? Math.max(0, Math.min(31536000, configured)) : 86400;
    res.type(file.mime).headers({ 'accept-ranges': 'bytes', etag: file.etag, 'last-modified': modified,
      'cache-control': `public, max-age=${maxAge}, immutable`, 'x-content-type-options': 'nosniff' });
    const noneMatch = req.headers['if-none-match'];
    const unmodified = noneMatch ? noneMatch.split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === file.etag)
      : !!req.headers['if-modified-since'] && Date.parse(modified) <= Date.parse(req.headers['if-modified-since']);
    if (unmodified) return res.code(304).send();
    let range: { start: number; end: number } | undefined;
    const ifRangeHeader = req.headers['if-range'];
    const ifRange = Array.isArray(ifRangeHeader) ? ifRangeHeader[0] : ifRangeHeader;
    const mayRange = !ifRange || ifRange === file.etag || (!ifRange.startsWith('"') && !ifRange.startsWith('W/') && Date.parse(ifRange) >= Date.parse(modified));
    if (!head && req.headers.range && mayRange) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (match && (match[1] || match[2]) && file.size > 0) {
        const suffix = match[1] === '';
        const start = suffix ? Math.max(0, file.size - Number(match[2])) : Number(match[1]);
        const end = suffix || match[2] === '' ? file.size - 1 : Math.min(file.size - 1, Number(match[2]));
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && start < file.size) range = { start, end };
      }
      if (!range) return res.code(416).header('content-range', `bytes */${file.size}`).send();
    }
    res.header('content-length', range ? range.end - range.start + 1 : file.size);
    if (range) res.code(206).header('content-range', `bytes ${range.start}-${range.end}/${file.size}`);
    if (head) return res.send();
    const stream = storage.readStream(key, range);
    const close = () => stream.destroy();
    res.raw.once('close', close);
    stream.once('close', () => res.raw.off('close', close));
    return res.send(stream);
  }
}
