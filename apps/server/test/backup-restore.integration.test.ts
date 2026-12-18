import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, writeFile, readdir, rm, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { cAssets, cExportJobs, cProjects } from '@actiwave/db';
import { registerBlob, bindAssetFile } from '@actiwave/db/files';
import { LocalDiskStorage } from '@actiwave/storage';
import { createBackup, restoreBackup, verifyBackup } from '../scripts/backup-runner.mjs';
import { db } from '../src/infra/db/client';
import { createTestApp } from './app';
import { saveShot, truncateUsers } from './helpers';
import { testAdminUrl } from './database-safety';

it.runIf(!!process.env.TEST_POSTGRES_CONTAINER)('真实一致快照备份、增量文件、受控配置、隔离恢复及登录/历史播放/导出文件通过', async () => {
  await truncateUsers();
  const root = await mkdtemp(join(tmpdir(), 'aw-backup-restore-')), fixtureRoot = join(root, 'source-files'), pool = join(root, 'backups');
  const files = new LocalDiskStorage(fixtureRoot), app = await createTestApp();
  const source = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL), admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  const name = `actiwave_test_restore_${randomUUID().replaceAll('-','')}`, restoredUrl = new URL(adminUrl); restoredUrl.pathname = `/${name}`;
  let targetCreated = false, server: ReturnType<typeof spawn> | undefined;
  try {
    const username = `restore_${randomUUID().slice(0,8)}`, password = 'Restore-Test-2026';
    const registered = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password } }); expect(registered.statusCode).toBe(201);
    const auth = { authorization: `Bearer ${registered.json().accessToken}` };
    await app.inject({ method: 'POST', url: '/api/users/me/become-creator', headers: auth });
    const p = await app.inject({ method: 'POST', url: '/api/creator/projects', headers: auth, payload: { title: '恢复演练作品', synopsis: '发布快照应原样恢复' } }); const id = p.json().id;
    const [project] = await db.select().from(cProjects).where(eq(cProjects.id,id));
    const imageKey = `${id}/restore.png`, image = Buffer.from('restore-image-fixture'); await files.put(imageKey,image);
    const blob = await registerBlob(db, { backend: 'local', storageKey: imageKey, ...await files.inspect(imageKey) });
    const [asset] = await db.insert(cAssets).values({ projectId:id, kind:'image', source:'upload', status:'ready', adopted:true, storageKey:imageKey }).returning();
    await bindAssetFile(db,asset!.id,'',blob.id);
    const api = (method:any,suffix:string,payload?:any) => app.inject({method,url:`/api/creator/projects/${id}${suffix}`,headers:auth,payload});
    const shot = (await api('POST','/shots',{title:'结局'})).json().id;
    await saveShot(app,{url:`/api/creator/projects/${id}/shots/${shot}`,headers:auth,payload:{beats:[{id:'beat_restore',durationMs:1000,description:'恢复后仍可播放'}]}});
    await api('PUT','/graph',{baseVersion:0,graph:{nodes:[{id:'start',kind:'start'},{id:'end',kind:'ending',shot}],edges:[{from:'start',to:'end'}]}});
    await api('PATCH','',{baseRevision:1,coverAssetId:asset!.id,visibility:'public',allowRemix:true});
    expect((await api('POST','/publish',{idempotencyKey:randomUUID()})).statusCode).toBe(201);
    const bundle = (await app.inject({method:'GET',url:`/api/works/${id}/versions/1/bundle`})).json();
    const zipKey = `${id}/restore.app.zip`, zip = Buffer.from('verified-export-zip'); await files.put(zipKey,zip);
    const zipBlob = await registerBlob(db,{backend:'local',storageKey:zipKey,...await files.inspect(zipKey)});
    await db.insert(cExportJobs).values({projectId:id,version:1,target:'macos-app',status:'done',storageKey:zipKey,blobId:zipBlob.id,createdBy:project!.ownerId});
    const configFile = join(root,'test-environment.secret'); await writeFile(configFile,'APP_SECRET=test-app-secret\nJWT_SECRET=test-secret\n',{mode:0o600});
    const database = new URL(process.env.DATABASE_URL!).pathname.slice(1), container = process.env.TEST_POSTGRES_CONTAINER!;
    const dumpCommand = ['docker','exec',container,'pg_dump','-U','actiwave_test','-d',database,'--no-owner','--no-privileges'];
    let backupError: unknown;
    const pending = createBackup({root:pool,storage:fixtureRoot,databaseUrl:process.env.DATABASE_URL,configFile,id:'consistent-first',kind:'daily'}).catch((error:unknown)=>{backupError=error;});
    const stage = join(pool,'.partial','consistent-first'); let snapshot: string | undefined;
    for(let attempt=0;attempt<100;attempt++) { if(backupError) throw backupError; try { snapshot=await readFile(join(stage,'dump.snapshot'),'utf8');break; } catch { await delay(50); } }
    expect(snapshot).toBeTruthy();
    await expect(createBackup({root:pool,storage:fixtureRoot,databaseUrl:process.env.DATABASE_URL,id:'concurrent-blocked',dumpCommand})).rejects.toThrow(/另一备份/);
    // 在导出快照之后修改活库;dump与文件清单仍须属于之前的时刻。
    await source`update users set nickname='备份之后的昵称' where id=${project!.ownerId}`;
    await source`update c_projects set title='备份之后的草稿' where id=${id}`;
    expect((await app.inject({method:'POST',url:'/api/auth/register',payload:{username:`later_${randomUUID().slice(0,8)}`,password}})).statusCode).toBe(201);
    const dump = spawn(dumpCommand[0]!, [...dumpCommand.slice(1),`--snapshot=${snapshot}`], {stdio:['ignore','pipe','ignore']});
    const exited = new Promise<void>((done,fail)=>{dump.once('error',fail);dump.once('close',code=>code===0?done():fail(new Error('pg_dump失败')));});
    await Promise.all([pipeline(dump.stdout!,createGzip(),createWriteStream(join(stage,'database.sql.gz'))),exited]);
    await writeFile(join(stage,'dump.complete'),''); const first = await pending; expect(first).toBeTruthy();
    expect(first!.counts.users).toBe(1); expect(first!.files.map((f:any)=>f.key).sort()).toEqual([imageKey,zipKey].sort());
    expect((await source`select backup_lease_until from c_file_control where id='global'`)[0]!.backup_lease_until).toBeNull();
    const second = await createBackup({root:pool,storage:fixtureRoot,databaseUrl:process.env.DATABASE_URL,configFile,id:'incremental-second',kind:'daily',dumpCommand});
    expect(second.counts.users).toBe(2); expect(second.files).toEqual(first!.files);
    const folders = await readdir(join(pool,'blobs')); let objectCount=0; for(const folder of folders) objectCount+=(await readdir(join(pool,'blobs',folder))).length; expect(objectCount).toBe(2);
    const object = join(pool,'blobs',first!.files[0]!.sha256.slice(0,2),first!.files[0]!.sha256), original=await readFile(object);
    await writeFile(object,'corrupt'); await expect(verifyBackup(pool,'consistent-first')).rejects.toThrow(/checksum/); await writeFile(object,original);
    await admin`create database ${admin(name)}`; targetCreated=true;
    const restoreStarted=Date.now();
    const storage = join(root,'restored-files'), report = await restoreBackup({root:pool,id:'consistent-first',databaseUrl:restoredUrl.toString(),storage,psqlCommand:['docker','exec','-i',container,'psql','-X','-v','ON_ERROR_STOP=1','-U','actiwave_test','-d',name]});
    expect(report).toMatchObject({status:'ok',migrationsVerified:true,fileCount:2});
    const check=postgres(restoredUrl.toString(),{max:1,onnotice:()=>{}});
    try { expect((await check`select count(*)::int as n from users`)[0]!.n).toBe(1); expect((await check`select nickname from users`)[0]!.nickname).not.toBe('备份之后的昵称'); expect((await check`select gc_enabled,backup_token from c_file_control where id='global'`)[0]).toMatchObject({gc_enabled:false,backup_token:null}); } finally {await check.end();}
    const probe=createServer();await new Promise<void>(done=>probe.listen(0,'127.0.0.1',done));const port=(probe.address() as any).port;await new Promise<void>(done=>probe.close(()=>done()));
    const entry=process.env.RESTORE_SERVER_ENTRY ?? resolve(import.meta.dirname,'../dist/main.js');
    server=spawn(process.execPath,[entry],{cwd:resolve(import.meta.dirname,'..'),env:{...process.env,DATABASE_URL:restoredUrl.toString(),STORAGE_DIR:storage,PORT:String(port),LOG_LEVEL:'fatal'},stdio:'ignore'});
    const base=`http://127.0.0.1:${port}`;let online=false;for(let i=0;i<150;i++){try{if((await fetch(`${base}/api/health`)).ok){online=true;break;}}catch{}await delay(50);}expect(online).toBe(true);
    const login=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password})});expect(login.status).toBe(200);
    const detail=await fetch(`${base}/api/works/${id}`);expect(detail.status).toBe(200);expect(await detail.json()).toMatchObject({title:'恢复演练作品',latestVersion:1});
    expect(await(await fetch(`${base}/api/works/${id}/versions/1/bundle`)).json()).toEqual(bundle);
    expect(Buffer.from(await(await fetch(`${base}/api/files/${zipKey}`)).arrayBuffer())).toEqual(zip);
    const actual={...report,recoveryAndSmokeMs:Date.now()-restoreStarted,snapshotAgeAtSmokeMs:Date.now()-Date.parse(report.snapshotAt),fixtureOnly:true,loginVerified:true,publicWorkVerified:true,historicalBundleVerified:true,exportFileVerified:true};
    if(process.env.BACKUP_RESTORE_REPORT) await writeFile(process.env.BACKUP_RESTORE_REPORT,JSON.stringify(actual,null,2));
    // 缺失引用文件使下一次备份失败,不写成功manifest,并释放GC租约。
    await files.delete(imageKey);
    const lost = first!.files.find((file:any)=>file.key===imageKey)!;
    await unlink(join(pool,'blobs',lost.sha256.slice(0,2),lost.sha256));
    await expect(createBackup({root:pool,storage:fixtureRoot,databaseUrl:process.env.DATABASE_URL,id:'missing-file',dumpCommand})).rejects.toThrow();
    await expect(readFile(join(pool,'snapshots','missing-file','manifest.json'))).rejects.toThrow();
    expect((await source`select backup_lease_until from c_file_control where id='global'`)[0]!.backup_lease_until).toBeNull();
  } finally {
    if(server){server.kill('SIGTERM');await Promise.race([new Promise(done=>server!.once('close',done)),delay(3000).then(()=>server!.kill('SIGKILL'))]);}
    await app.close();await source.end();if(targetCreated) await admin`drop database ${admin(name)} with (force)`;await admin.end();await rm(root,{recursive:true,force:true});
  }
},60_000);
