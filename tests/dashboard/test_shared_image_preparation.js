// Exercise the shared-photo adapter against the real attachment state machine.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../../dashboard/static/js/lxmf.js'),'utf8');
function extract(name) {
    const start = source.indexOf('function '+name+'('), brace = source.indexOf('{',start);
    assert(start>=0); let depth=0;
    for(let n=brace;n<source.length;n++){if(source[n]==='{')depth++;if(source[n]==='}'&&--depth===0)return source.slice(start,n+1);}
    throw Error('unterminated '+name);
}
function fixture(disposition='still',prompt=true,choice='medium') {
    const calls=[],choices=[];
    const ctx={_pendingAttachmentToken:0,lxmfActiveContact:'recipient',lxmfPendingFile:null,
        renderPendingFile(){},showToast(){}, _attachmentCancelledError:()=>({cancelled:true}),
        _stageAttachmentBlob(){throw Error('Shared sources must never pass through WebView Blob staging');},
        _imageProfileLabel: x=>x, _imagePreviewUrl:()=> 'blob:tiny-preview',
        _chooseImageSize:async()=>{choices.push('size');return choice;},
        _chooseImageFileFallback:async()=>{choices.push('fallback');return choice;},
        clearPendingFile(){ctx._pendingAttachmentToken++;ctx.lxmfPendingFile=null;},
        document: {activeElement: {id:'composer'}},
        RS:{composer:{dismissForReplacement:async()=>{choices.push('dismiss-keyboard');}},invoke:async(name,args)=>{calls.push({name,args});
            if(name==='inspect_image_attachment_stage')return{disposition,should_prompt:prompt};
            if(name==='prepare_image_attachment_stage')return{file_name:'photo.jpg',mime:'image/jpeg',size:321,profile:args.args.profile};
            return{};
        }}
    };
    vm.createContext(ctx);
    for(const name of ['_isCurrentPendingAttachment','_finishPendingImageAsFile','_restageImage','_stageSelectedImage','_looksLikeImageAttachment','removePendingFile','attachShared']) vm.runInContext(extract(name),ctx);
    return{ctx,calls,choices};
}
(async()=>{
    let focusCount=0;
    let touch=false, blurCount=0;
    const input={value:'',style:{},focus(){focusCount++;},blur(){blurCount++;}};
    const navigation={_canonicalConversationHash:x=>x,_ghostConversationHash:null,lxmfActiveContact:null,_lxmfDrafts:{},
        document:{getElementById:()=>input,activeElement:null},_activateConversation(hash){navigation.lxmfActiveContact=hash;return{hash};},
        _mobileMessageActionsUseLongPress:()=>touch,_loadConversation(){},_ensureGhostRow(){},isCompactLayout:()=>false,
        _saveActiveDraft(){},_restoreActiveDraft(){},_latestConversationThread:()=>''};
    vm.createContext(navigation);vm.runInContext(extract('openConversationWith'),navigation);
    navigation.openConversationWith('one'); assert.equal(focusCount,1,'ordinary navigation keeps composer focus');
    navigation.openConversationWith('two',{focusComposer:false}); assert.equal(focusCount,1,'shared photo navigation does not open the keyboard');
    touch=true; navigation.openConversationWith('three'); assert.equal(focusCount,1,'a chat opens on a phone with the keyboard down');
    navigation.openConversationWith('four',{focusComposer:true}); assert.equal(focusCount,2,'a new message opens it ready to type');
    navigation.document.activeElement=input;
    navigation.openConversationWith('four'); assert.equal(blurCount,0,'the open chat keeps what is being typed');
    navigation.openConversationWith('five'); assert.equal(blurCount,1,'another chat closes the keyboard');
    const dialogs=fs.readFileSync(path.join(__dirname,'../../dashboard/static/js/dialogs.js'),'utf8');
    assert(dialogs.includes("_rsText('span', 'ui-tag ui-tag--accent', 'Recommended')"),'Recommended is the kit accent tag (4 px, sentence case), never a pill');
    for(const [disposition,prompt,choice,expected] of [['still',true,'medium','prepare_image_attachment_stage'],['still',false,'actual','prepare_image_attachment_stage'],['animated',false,'file','mark_image_attachment_stage_as_file']]){
        const f=fixture(disposition,prompt,choice);
        const pending=f.ctx.attachShared({name:'original.jpg',mime:'image/jpeg',size:2_000_000},()=>Promise.resolve('native-token'));
        assert.equal(await pending.stage_promise,'native-token');
        assert(f.calls.some(c=>c.name===expected));
        assert.equal(pending.preparing,false);
        if(disposition==='still'){
            assert.equal(pending.size,321);
            assert.equal(f.calls.find(c=>c.name==='prepare_image_attachment_stage').args.args.automatic,!prompt);
        }
        assert.deepEqual(f.choices, prompt || disposition !== 'still' ? ['dismiss-keyboard', disposition==='still'?'size':'fallback'] : []);
    }
    const cancelled=fixture('still',true,null);
    let removed=0;
    const pending=cancelled.ctx.attachShared({name:'photo.jpg'},()=>Promise.resolve('cancel-token'),()=>removed++);
    assert.equal(await pending.stage_promise,null);
    assert.equal(cancelled.ctx.lxmfPendingFile,null);
    assert.equal(removed,1,'Cancel in the size chooser lets the share go');
    assert(cancelled.calls.some(c=>c.name==='cancel_attachment_stage'));
    const stale=fixture();let resolve;
    const late=stale.ctx.attachShared({name:'photo.jpg'},()=>new Promise(r=>resolve=r));
    for(let i=0;i<5;i++)await Promise.resolve();
    stale.ctx.clearPendingFile();resolve('late-token');
    assert.equal(await late.stage_promise,null);
    assert(stale.calls.some(c=>c.name==='cancel_attachment_stage'));
    assert(!stale.calls.some(c=>c.name==='inspect_image_attachment_stage'));
    const dismissed=fixture();let settled;
    dismissed.ctx.RS.composer.dismissForReplacement=()=>new Promise(r=>settled=r);
    const waiting=dismissed.ctx.attachShared({name:'photo.jpg'},()=>Promise.resolve('waiting-token'));
    for(let i=0;i<10;i++)await Promise.resolve();
    assert(settled, 'the keyboard transition is awaited');
    dismissed.ctx.clearPendingFile();settled();
    assert.equal(await waiting.stage_promise,null);
    assert.deepEqual(dismissed.choices, [], 'retired attachment cannot open a late size sheet');
    assert(dismissed.calls.some(c=>c.name==='cancel_attachment_stage'));
    const pdf=fixture();
    const file=pdf.ctx.attachShared({name:'ticket.pdf',mime:'application/pdf',size:90_000},()=>Promise.resolve('file-token'),()=>removed++);
    assert.equal(await file.stage_promise,'file-token');
    assert.equal(file.preparing,false);
    assert.deepEqual(pdf.choices,[],'a file has no size to choose');
    assert(!pdf.calls.length);
    const gone=fixture();gone.ctx.showToast=()=>{};
    const lost=gone.ctx.attachShared({name:'ticket.pdf',mime:'application/pdf',size:90_000},()=>Promise.reject(new Error('unreadable')),()=>removed++);
    assert.equal(await lost.stage_promise,null);
    assert.equal(gone.ctx.lxmfPendingFile,null);
    assert.equal(removed,1,'a failure keeps the share');
    console.log('Shared photo preparation: native staging, sizing, actual, file fallback, cancellation and stale replies passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
