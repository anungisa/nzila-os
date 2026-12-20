import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, copyFileSync, mkdirSync, existsSync, rmSync, symlinkSync, unlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hashInstitutionalManifest, type InstitutionalManifest, type ArtifactKind } from '../institutionalArchive';

const roots:string[]=[];
afterEach(()=>{for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});});
const tool=fileURLToPath(new URL('../../../../../../scripts/oci/offline-restore.py',import.meta.url));
const kinds:ArtifactKind[]=['readme','decision_history','evidence_index','dependency_map','exercise_records','stabilization_records','governing_instruments'];
function fixture(){
  const root=mkdtempSync(join(tmpdir(),'oci-offline-'));roots.push(root);
  const script=join(root,'restore.py');copyFileSync(tool,script);
  const bytes=Buffer.from('Données institutionnelles — synthetic fixture\n','utf8');
  const manifest:InstitutionalManifest={version:'1.0.0',institutionId:'org-a',workbookId:'wb-a',
    entries:kinds.map(kind=>({path:'records/'+kind+'.txt',kind,byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}))};
  const bundle={manifest,payloads:manifest.entries.map(e=>({path:e.path,base64:bytes.toString('base64')}))};
  const checkpoint={institutionId:manifest.institutionId,workbookId:manifest.workbookId,
    manifestHash:hashInstitutionalManifest(manifest),requiredKinds:kinds.slice()};
  const bundlePath=join(root,'bundle.json'),checkpointPath=join(root,'checkpoint.json'),dest=join(root,'restored');
  const save=()=>{writeFileSync(bundlePath,JSON.stringify(bundle));writeFileSync(checkpointPath,JSON.stringify(checkpoint));};
  const run=()=>spawnSync('python3',['-I',script,'--bundle',bundlePath,'--checkpoint',checkpointPath,'--destination',dest],
    {cwd:root,encoding:'utf8',env:{PATH:process.env.PATH??'/usr/bin:/bin'},timeout:15000});
  const verify=()=>spawnSync('python3',['-I',script,'--checkpoint',checkpointPath,'--destination',dest,'--verify-restored'],
    {cwd:root,encoding:'utf8',env:{PATH:process.env.PATH??'/usr/bin:/bin'},timeout:15000});
  save();
  return {root,bytes,bundle,checkpoint,bundlePath,checkpointPath,dest,save,run,verify};
}
describe('OCI standalone offline byte restoration',()=>{
  it('restores all exact bytes with a separately supplied TypeScript-compatible checkpoint outside the repository',()=>{
    const f=fixture(),r=f.run();
    expect(r.status,r.stderr).toBe(0);
    for(const e of f.bundle.manifest.entries)expect(readFileSync(join(f.dest,'payloads',e.path))).toEqual(f.bytes);
    const receipt=JSON.parse(readFileSync(join(f.dest,'restore-receipt.json'),'utf8'));
    expect(receipt).toMatchObject({status:'restored_bytes_match',manifestHash:f.checkpoint.manifestHash,artifactCount:7,
      semanticRestorationVerified:false,operationalContinuityVerified:false,independentReview:false,exportAuthorized:false});
    expect(JSON.parse(readFileSync(join(f.dest,'manifest.json'),'utf8'))).toEqual(f.bundle.manifest);
  });
  it('refuses an altered independent commitment and cross-tenant replay without creating a destination',()=>{
    const f=fixture();f.checkpoint.manifestHash='0'.repeat(64);f.save();
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
    f.checkpoint.manifestHash=hashInstitutionalManifest(f.bundle.manifest);f.checkpoint.institutionId='org-b';f.save();
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
  });
  it('refuses altered bytes, malformed base64, duplicate and extra payloads',()=>{
    const f=fixture(),original=f.bundle.payloads.slice();
    for(const p of [[{...original[0]!,base64:Buffer.alloc(f.bytes.length).toString('base64')},...original.slice(1)],
      [{...original[0]!,base64:'***'},...original.slice(1)],[...original,original[0]!],
      [{...original[0]!,path:'extra.txt'},...original.slice(1)]]){
      f.bundle.payloads=p;f.save();expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
    }
  });
  it('rejects unsafe paths even with matching manifest commitment',()=>{
    const f=fixture();
    for(const path of ['../escape','/escape','records/con.txt','records/a/../escape','records/name.','records//name']){
      const entries=f.bundle.manifest.entries as InstitutionalManifest['entries'][number][];
      entries[0]={...entries[0]!,path};f.bundle.payloads[0]={...f.bundle.payloads[0]!,path};
      f.checkpoint.manifestHash=hashInstitutionalManifest(f.bundle.manifest);f.save();
      expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
    }
  });
  it('refuses missing required artifact coverage even when the checkpoint hash matches',()=>{
    const f=fixture();(f.bundle.manifest.entries as unknown[]).pop();f.bundle.payloads.pop();
    f.checkpoint.manifestHash=hashInstitutionalManifest(f.bundle.manifest);f.save();
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
  });
  it('never overwrites a pre-existing output directory',()=>{
    const f=fixture();mkdirSync(f.dest);writeFileSync(join(f.dest,'keep.txt'),'keep');
    expect(f.run().status).not.toBe(0);expect(readFileSync(join(f.dest,'keep.txt'),'utf8')).toBe('keep');
  });
  it('rejects duplicate JSON keys instead of accepting ambiguous commitments',()=>{
    const f=fixture();writeFileSync(f.checkpointPath,JSON.stringify(f.checkpoint).replace('"institutionId":"org-a"','"institutionId":"org-b","institutionId":"org-a"'));
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
  });
  it('refuses noninteger manifest byte counts and file-directory collisions',()=>{
    const f=fixture();
    const entries=f.bundle.manifest.entries as InstitutionalManifest['entries'][number][];
    entries[0]={...entries[0]!,path:'records'};
    f.bundle.payloads[0]={...f.bundle.payloads[0]!,path:'records'};
    f.checkpoint.manifestHash=hashInstitutionalManifest(f.bundle.manifest);f.save();
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
    entries[0]={...entries[0]!,path:'records/readme.txt',byteLength:1.5};
    f.bundle.payloads[0]={...f.bundle.payloads[0]!,path:'records/readme.txt'};
    f.checkpoint.manifestHash=hashInstitutionalManifest(f.bundle.manifest);f.save();
    expect(f.run().status).not.toBe(0);expect(existsSync(f.dest)).toBe(false);
  });
});

describe('OCI offline independent readback',()=>{
  it('verifies with the separately held checkpoint after the original bundle is removed, without rewriting receipts',()=>{
    const f=fixture();expect(f.run().status).toBe(0);unlinkSync(f.bundlePath);
    const receipt=join(f.dest,'restore-receipt.json'),before=readFileSync(receipt);
    expect(f.verify().status).toBe(0);expect(readFileSync(receipt)).toEqual(before);
  });
  it('refuses a changed payload, even when its byte length is unchanged',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    writeFileSync(join(f.dest,'payloads',f.bundle.manifest.entries[0]!.path),Buffer.alloc(f.bytes.length));
    expect(f.verify().status).not.toBe(0);
  });
  it('refuses a forged or missing receipt, including a boolean replaced by a number',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    const p=join(f.dest,'restore-receipt.json'),original=JSON.parse(readFileSync(p,'utf8'));
    for(const receipt of [{...original,operationalContinuityVerified:true},{...original,exportAuthorized:0},{...original,artifactCount:8}]){
      writeFileSync(p,JSON.stringify(receipt));expect(f.verify().status).not.toBe(0);
    }
    unlinkSync(p);expect(f.verify().status).not.toBe(0);
  });
  it('rejects extra files, directories and missing payloads',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    const extra=join(f.dest,'extra.txt');writeFileSync(extra,'extra');expect(f.verify().status).not.toBe(0);unlinkSync(extra);
    const dir=join(f.dest,'payloads','extra');mkdirSync(dir);expect(f.verify().status).not.toBe(0);rmSync(dir,{recursive:true});
    unlinkSync(join(f.dest,'payloads',f.bundle.manifest.entries[0]!.path));expect(f.verify().status).not.toBe(0);
  });
  it('refuses symlink substitution at payload and directory boundaries even when bytes match',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    const p=join(f.dest,'payloads',f.bundle.manifest.entries[0]!.path),other=join(f.root,'other.txt');
    renameSync(p,other);symlinkSync(other,p);expect(f.verify().status).not.toBe(0);
    unlinkSync(p);renameSync(other,p);
    const directory=join(f.dest,'payloads'),moved=join(f.root,'moved');
    renameSync(directory,moved);symlinkSync(moved,directory,'dir');expect(f.verify().status).not.toBe(0);
  });
  it('refuses manifest substitution and a wrong independently held scope',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    const p=join(f.dest,'manifest.json');
    writeFileSync(p,JSON.stringify({...f.bundle.manifest,workbookId:'other'}));expect(f.verify().status).not.toBe(0);
    writeFileSync(p,JSON.stringify(f.bundle.manifest));f.checkpoint.institutionId='org-b';f.save();
    expect(f.verify().status).not.toBe(0);
  });
  it('refuses receipt promotion and a symlinked output root',()=>{
    const f=fixture();expect(f.run().status).toBe(0);
    const moved=join(f.root,'moved-root');renameSync(f.dest,moved);symlinkSync(moved,f.dest,'dir');
    expect(f.verify().status).not.toBe(0);
  });
});
