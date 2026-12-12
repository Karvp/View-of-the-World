const { test, expect } = require("@playwright/test");
const { seedStorage, openAdultScreen } = require("./support/helpers");

const pack = (id, title = id) => ({
  id, title, type:"match", mediaType:"symbol", voiceData:null,
  items:["A","B","C","D"].map((label,i)=>({id:"item"+i,symbol:label,label}))
});
const file = (data,name="packs.json") => ({
  name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))
});
async function visit(page,screen="packs",packs=[pack("base")],progress) {
  await seedStorage(page,{preferences:{adultLock:false},packs,progress});
  await page.goto("/index.php");
  await openAdultScreen(page,screen);
}
async function addPack(page,title) {
  await page.locator("#packTitleInput").fill(title);
  await page.locator("#packItemsInput").fill("A | Apple\nB | Ball\nC | Cat\nD | Dog");
  await page.locator("#packSaveBtn").click();
}
const readPacks=page=>page.evaluate(()=>JSON.parse(localStorage.getItem("votw.content-packs.v1")));

test.describe("Audit fixes: safety and data integrity",()=>{
  test("a 31st pack is rejected without persisting hidden content",async({page})=>{
    await visit(page,"packs",Array.from({length:30},(_,i)=>pack("p"+i)));
    await addPack(page,"should not exist");
    expect((await readPacks(page)).length).toBe(30);
    await page.reload();
    await openAdultScreen(page,"packs");
    await expect(page.locator("#packLibraryList .pack-library-item")).toHaveCount(30);
    expect((await readPacks(page)).length).toBe(30);
  });
  test("pre-existing 31 packs remain visible and survive edits without truncation",async({page})=>{
    await visit(page,"packs",Array.from({length:31},(_,i)=>pack("legacy"+i)));
    await expect(page.locator("#packLibraryList .pack-library-item")).toHaveCount(31);
    await page.locator('[data-edit-pack="legacy0"]').click();
    await page.locator("#packTitleInput").fill("legacy updated");
    await page.locator("#packSaveBtn").click();
    await expect.poll(async()=>(await readPacks(page)).length).toBe(31);
    await page.reload();
    await openAdultScreen(page,"packs");
    await expect(page.locator("#packLibraryList .pack-library-item")).toHaveCount(31);
    expect((await readPacks(page)).some(x=>x.id==="legacy30")).toBe(true);
  });
  test("duplicate IDs in backup become distinct; deleting one retains the other",async({page})=>{
    await visit(page,"progress");
    await page.locator("#restoreBackupInput").setInputFiles(file({
      schema:"votw-full-backup",schemaVersion:4,
      preferences:{adultLock:false},progress:{sessions:[],activities:{}},
      contentPacks:[pack("dup","First"),pack("dup","Second")]
    },"backup.json"));
    await page.locator("#appDialogConfirmBtn").click();
    await expect(page.locator("#appDialog")).toBeHidden();
    let saved=await readPacks(page);
    expect(saved.map(x=>x.id)).toHaveLength(2);
    expect(new Set(saved.map(x=>x.id)).size).toBe(2);
    await page.locator('[data-route="packs"]').click();
    await page.locator('[data-delete-pack="dup"]').click();
    await page.locator("#appDialogConfirmBtn").click();
    await expect.poll(async()=>(await readPacks(page)).length).toBe(1);
    expect((await readPacks(page))[0].title).toBe("Second");
  });
  test("failed journal rollback blocks new changes until reload",async({page})=>{
    await visit(page,"packs",[pack("original")],{version:4,sessions:[],activities:{}});
    await page.evaluate(()=>{
      const keys=["votw.preferences.v2","votw.progress.v2","votw.content-packs.v1"];
      const previous=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
      localStorage.setItem("votw.restore-journal.v1",JSON.stringify({version:1,previous}));
      const changed=[{id:"partial",title:"Partial",type:"match",mediaType:"symbol",voiceData:null,
        items:["A","B","C","D"].map((x,i)=>({id:"item"+i,symbol:x,label:x}))}];
      localStorage.setItem("votw.content-packs.v1",JSON.stringify(changed));
      sessionStorage.setItem("__rollbackFailsOnce","1");
    });
    await page.addInitScript(()=>{
      if(sessionStorage.getItem("__rollbackFailsOnce")==="1"){
        sessionStorage.removeItem("__rollbackFailsOnce");
        const orig=Storage.prototype.setItem;
        let blocked=true;
        Storage.prototype.setItem=function(k,v){
          if(blocked && k==="votw.progress.v2"){
            blocked=false;throw new DOMException("Transient quota","QuotaExceededError");
          }
          return orig.call(this,k,v);
        };
      }
    });
    await page.reload();
    await openAdultScreen(page,"packs");
    expect(await page.evaluate(()=>Boolean(localStorage.getItem("votw.restore-journal.v1")))).toBe(true);
    await page.locator("#importPacksInput").setInputFiles(file({schema:"votw-content-packs",version:2,packs:[pack("new-after-error")]}));
    expect((await readPacks(page)).some(x=>x.id==="new-after-error")).toBe(false);
    await page.reload();
    expect((await readPacks(page)).map(x=>x.id)).toEqual(["original"]);
    expect(await page.evaluate(()=>localStorage.getItem("votw.restore-journal.v1"))).toBeNull();
  });
  test("stale second tab cannot overwrite another tab's new pack and may retry",async({page})=>{
    await visit(page);
    const other=await page.context().newPage();
    await other.goto("/index.php");
    await openAdultScreen(other,"packs");
    await addPack(page,"created in first tab");
    await expect.poll(async()=>(await readPacks(page)).length).toBe(2);
    await addPack(other,"created in second tab");
    await expect.poll(async()=>(await readPacks(other)).some(x=>x.title==="created in first tab")).toBe(true);
    expect((await readPacks(page)).some(x=>x.title==="created in second tab")).toBe(false);
    // User retries deliberately after the stale tab has refreshed.
    await addPack(other,"created in second tab");
    await expect.poll(async()=>(await readPacks(page)).length).toBe(3);
    const names=(await readPacks(page)).map(x=>x.title);
    expect(names).toEqual(expect.arrayContaining(["created in first tab","created in second tab"]));
    await other.close();
  });
  test("stopping a recording prevents premature save and preserves finished voice",async({page})=>{
    await page.addInitScript(()=>{
      window.__micProof={active:0,stopped:0};
      Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>{
        window.__micProof.active++;
        let stopped=false;
        return {getTracks:()=>[{stop(){if(!stopped){stopped=true;window.__micProof.active--;window.__micProof.stopped++;}}}]};
      }}});
      window.MediaRecorder=class extends EventTarget {
        static isTypeSupported(){return false}
        constructor(){super();this.state="inactive";this.mimeType="audio/webm";}
        start(){this.state="recording";}
        stop(){this.state="inactive";setTimeout(()=>{
          this.dispatchEvent(new BlobEvent("dataavailable",{data:new Blob(["recorded"],{type:"audio/webm"})}));
          this.dispatchEvent(new Event("stop"));
        },450);}
      };
    });
    await visit(page,"packs",[pack("voice")]);
    await page.locator('[data-edit-pack="voice"]').click();
    await page.locator("#startVoiceRecordBtn").click();
    await expect.poll(()=>page.evaluate(()=>window.__micProof.active)).toBe(1);
    await page.locator("#stopVoiceRecordBtn").click();
    expect(await page.evaluate(()=>window.__micProof.active)).toBe(0);
    await expect(page.locator("#packSaveBtn")).toBeDisabled();
    await page.evaluate(()=>document.getElementById("packForm").requestSubmit());
    expect((await readPacks(page))[0].voiceData).toBeNull();
    await expect(page.locator("#packSaveBtn")).toBeEnabled();
    await page.locator("#packSaveBtn").click();
    await expect.poll(async()=>Boolean((await readPacks(page))[0].voiceData)).toBe(true);
  });
  test("late photo encoding cannot repopulate images after cancel",async({page})=>{
    await visit(page,"packs",[pack("photo")]);
    await page.locator('[data-edit-pack="photo"]').click();
    await page.locator("#packSourceInput").selectOption("photo");
    await page.evaluate(()=>{
      window.__photoProbe={ready:false,finish:null};
      HTMLCanvasElement.prototype.toBlob=function(cb){
        window.__photoProbe.ready=true;
        window.__photoProbe.finish=()=>cb(new Blob(["test"],{type:"image/jpeg"}));
      };
    });
    await page.locator("#packPhotoInput").setInputFiles({
      name:"tiny.png",mimeType:"image/png",
      buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==","base64")
    });
    await page.waitForFunction(()=>window.__photoProbe.ready);
    await page.locator("#cancelPackEditBtn").click();
    await page.evaluate(()=>window.__photoProbe.finish());
    await page.waitForTimeout(350);
    await expect(page.locator("#packPhotoPreview .photo-pack-item")).toHaveCount(0);
  });
  test("malformed PNG bytes are rejected even when Base64 syntax is correct",async({page})=>{
    await visit(page);
    const invalid=pack("invalid-image");
    invalid.items[0].image="data:image/png;base64,aGVsbG8=";
    await page.locator("#importPacksInput").setInputFiles(file({schema:"votw-content-packs",version:2,packs:[invalid]}));
    expect((await readPacks(page)).map(x=>x.id)).toEqual(["base"]);
  });
  test("genuine tiny PNG can still be imported",async({page})=>{
    await visit(page);
    const valid=pack("valid-image");
    valid.items[0].image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
    await page.locator("#importPacksInput").setInputFiles(file({schema:"votw-content-packs",version:2,packs:[valid]}));
    await expect.poll(async()=>(await readPacks(page)).length).toBe(2);
    expect((await readPacks(page))[1].id).toBe("valid-image");
  });
});
