import { expect, it } from 'vitest';
import { verifyPublishedFile } from './verify-file';
it('新版本拒绝清单外/被替换文件,旧Bundle保持兼容',()=>{
 const manifest=[{blobId:'b',backend:'local',storageKey:'a.png',url:'/api/files/a.png',sha256:'expected',size:10,mime:'image/png'}];
 expect(()=>verifyPublishedFile(manifest,'a.png','expected',10)).not.toThrow();
 expect(()=>verifyPublishedFile(manifest,'a.png','changed',10)).toThrow(/校验失败/);
 expect(()=>verifyPublishedFile(manifest,'secret.png','expected',10)).toThrow(/校验失败/);
 expect(()=>verifyPublishedFile(null,'old.png','unknown',100)).not.toThrow();
});
