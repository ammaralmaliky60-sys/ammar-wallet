'use strict';
// The iOS project copies the web app into its bundle with a shell script of its own. That script kept naming a font
// folder after it was deleted and every build failed: run the real script and check nothing the page loads is left out.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const project=read('ios/WainRahat.xcodeproj/project.pbxproj');

test('the iOS copy script runs and takes every file the page loads',{skip:process.platform==='win32'&&'needs /bin/sh'},()=>{
 const script=JSON.parse(/shellScript = ("(?:[^"\\]|\\.)*");/.exec(project)[1]);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ios-bundle-'));
 try{
  execFileSync('/bin/sh',['-c',script],{stdio:'pipe',env:{...process.env,SRCROOT:path.join(root,'ios'),TARGET_BUILD_DIR:dir,UNLOCALIZED_RESOURCES_FOLDER_PATH:'Test.app'}});
  const has=f=>assert.ok(fs.existsSync(path.join(dir,'Test.app/WebApp',f)),`missing from the iOS bundle: ${f}`);
  const files=[...read('index.html').matchAll(/(?:src|href)="\.\/([^"?#]+)/g)].map(m=>m[1]);
  assert.ok(files.length>40,'index.html lists the app files');
  files.forEach(has);
  for(const css of files.filter(f=>f.endsWith('.css')))for(const [,url] of read(css).matchAll(/url\("\.\/([^"?#]+)/g))has(url);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the iOS app carries the name of the app',()=>{
 const name=JSON.parse(read('manifest.webmanifest')).short_name;
 const names=[...project.matchAll(/INFOPLIST_KEY_CFBundleDisplayName = "([^"]+)"/g)].map(m=>m[1]);
 assert.ok(names.length>0);
 assert.deepEqual([...new Set(names)],[name]);
});
