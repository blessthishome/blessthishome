(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const opsViews = new Set(["intake", "triage", "ops-access"]);
  const dests = ["Families", "Resale With Heart", "Consignment"];
  const tagPattern = /^BTH-[0-9A-F]{12}$/;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const text = id => $(id).value.trim();
  const cleanTag = value => String(value || "").trim().toUpperCase();
  const empty = () => ({intake:false,triage:false,transfer:false,manage:false});
  let caps = empty(), epoch = 0, wired = false, catalog = [], lines = [], donor = null, recipient = null;
  let queue = [], selected = new Set(), offset = 0, requestId = null, transferRetry = null, scanBatch = false;
  let stream = null, frame = 0, scannerCallback = null, scannerGeneration = 0;
  let busy = new Set(), lastReceipt = null, active = null, pendingViewLoad = 0;
  let pendingDonation=null, pendingOffset=0, pendingListGeneration=0, issuedInvite=null;
  const uuid = () => {
    if (!crypto.randomUUID) throw new Error("This browser cannot generate secure submission IDs. Open the HTTPS Hub.");
    return crypto.randomUUID();
  };
  const visible = (id,on) => $(id)?.classList.toggle("is-hidden",!on);
  function feedback(id,msg="",error=false) {
    const el=$(id); if(!el) return;
    el.textContent=msg; el.classList.toggle("ops-error",error);
  }
  function formatDate(value) {
    if(!value)return "";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"}).format(d);
  }
  function localDay() {
    const p=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
    const obj=Object.fromEntries(p.map(x=>[x.type,x.value]));return obj.year+"-"+obj.month+"-"+obj.day;
  }
  async function rpc(name,args={}) {
    const token=epoch, state=window.BTH_STATE, profileId=state?.profile?.id;
    if(!state?.supabase || state.demoMode || !state.profile) throw new Error("An active account is required.");
    const {data,error}=await state.supabase.rpc(name,args);
    if(token!==epoch || state.profile?.id!==profileId) throw new Error("Session changed.");
    if(error)throw new Error(error.message||"The request could not be completed.");
    return data;
  }
  async function operation(key,button,feedbackId,fn) {
    if(busy.has(key)||(["receive","pending-open","pending-cancel"].includes(key)&&["receive","pending-open","pending-cancel"].some(k=>busy.has(k)))||(["scan","assign","transfer","queue"].includes(key)&&["scan","assign","transfer","queue"].some(k=>busy.has(k))))return;
    const token=epoch; busy.add(key);
    const controls=["receive","pending-open","pending-cancel"].includes(key)?Array.from(document.querySelectorAll('[data-view-panel="intake"] input, [data-view-panel="intake"] select, [data-view-panel="intake"] textarea, [data-view-panel="intake"] button')).map(el=>[el,el.disabled]):[];
    controls.forEach(([el])=>el.disabled=true);
    if(button)button.disabled=true;
    try { await fn(); }
    catch(error) { if(token===epoch) feedback(feedbackId,error.message||"Unable to complete request.",true); }
    finally { if(token===epoch){busy.delete(key);controls.forEach(([el,disabled])=>{if(el.isConnected)el.disabled=disabled;});if(button)button.disabled=false;updateSelection();} }
  }
  function isOpsView(v){ return opsViews.has(v); }
  function canOpen(v) { return v==="intake"?caps.intake:v==="triage"?caps.triage||caps.transfer:v==="ops-access"?caps.manage:false; }
  function nav() {
    document.querySelectorAll("[data-bth-ops-nav]").forEach(b=>b.classList.toggle("is-hidden",!canOpen(b.dataset.view)));
    visible("opsInvitePanel",caps.intake&&(caps.triage||caps.manage));
    visible("opsAssignPanel",caps.triage);visible("opsTransferPanel",caps.transfer);visible("opsReportPanel",caps.triage||caps.manage);
    if($("opsTriageTitle"))$("opsTriageTitle").textContent=caps.triage?"Donation Triage":"Warehouse Transfers";
  }
  function reset() {
    if(!$("opsDonorMode"))return;
    epoch++;pendingViewLoad++;caps=empty();catalog=[];lines=[];donor=null;recipient=null;queue=[];selected.clear();offset=0;scanBatch=false;requestId=null;transferRetry=null;lastReceipt=null;active=null;busy.clear();stopCamera();
    pendingDonation=null;pendingOffset=0;pendingListGeneration++;issuedInvite=null;
    for(const id of ["opsInviteEmail","opsInviteLink","opsPendingSearch"])if($(id))$(id).value="";
    for(const id of ["opsPendingSummary","opsPendingPhotos","opsPendingResults"])if($(id))$(id).replaceChildren();
    for(const id of ["opsInviteFeedback","opsPendingFeedback"])feedback(id);
    for(const id of ["opsInviteOutput","opsPendingSelected","opsPendingPrevious","opsPendingNext"])visible(id,false);
    nav();
    for(const id of ["opsDonorSearch","opsFirst","opsLast","opsOrg","opsEmail","opsPhone","opsNotes","opsItemSearch","opsRecipientSearch","opsTransferNote"])if($(id))$(id).value="";
    for(const id of ["opsDonorResults","opsDonorSelected","opsRecipientResults","opsRecipientSelected","opsLines","opsQueue","opsReceipts","opsPeople","opsMappings","opsPrintPreview","opsPrintSheet","opsReportResult"])if($(id))$(id).replaceChildren();
    for(const id of ["opsIntakeFeedback","opsTagsFeedback","opsTriageFeedback","opsAccessFeedback"])feedback(id);
    document.querySelectorAll('[data-view-panel="intake"] input, [data-view-panel="intake"] select, [data-view-panel="intake"] textarea, [data-view-panel="intake"] button').forEach(el=>el.disabled=false);
    for(const id of ["opsSaveIntake","opsNewLine","opsDonorFind","opsPrintTags","opsUnusedTags","opsRefreshReceipts","opsScanSearch","opsSearchItems","opsFindRecipient","opsConfirmTransfer","opsReportRun","opsReloadPeople"])if($(id))$(id).disabled=false;
    if($("opsPrintDialog")?.open)$("opsPrintDialog").close();document.body.classList.remove("bth-ops-printing");
    $("opsEmailReceipt")?.removeAttribute("href");visible("opsEmailReceipt",false);
    if($("opsCameraManual"))$("opsCameraManual").value="";
    if($("opsDonorMode"))$("opsDonorMode").value="existing";
    if($("opsFilter"))$("opsFilter").value="open";
    if($("opsTransferDest"))$("opsTransferDest").value="Families";
    if($("opsFamilyProgram"))$("opsFamilyProgram").value="";
    visible("opsClearScanBatch",false);
    visible("opsDonorSelected",false);visible("opsRecipientSelected",false);updateDonorMode();updateTransferDest();
  }
  async function initialize() {
    const token=epoch;
    if(!$("opsDonorMode") || window.BTH_STATE?.demoMode || !window.BTH_STATE?.profile)return;
    try {wire();const p=await rpc("bth_ops_access_status");if(token!==epoch)return;caps={...empty(),...p};nav();}
    catch(error){if(token===epoch){caps=empty();nav();console.warn("BTH operations unavailable:",error.message);}}
  }
  function leaveView(next){if(next!==active){stopCamera();pendingViewLoad++;active=next;}}
  async function enterView(view) {
    if(!canOpen(view))return;active=view;
    const token=epoch, load=++pendingViewLoad;
    try {
      if(view==="intake"){
        catalog=await rpc("bth_ops_catalog"); if(token!==epoch||load!==pendingViewLoad)return;
        if(!lines.length)lines.push({type_id:"",tag:"",quantity:1,description:""});
        renderLines();updateDonorMode();try{await loadPending(true);}catch(e){if(token===epoch&&active===view)feedback("opsPendingFeedback",e.message,true);}if(token===epoch&&active===view)await loadReceipts();
      } else if(view==="triage"){
        if(!caps.triage && $("opsFilter").value==="unassigned")$("opsFilter").value="assigned";
        const unassigned=$("opsFilter").querySelector('option[value="unassigned"]'); if(unassigned)unassigned.disabled=!caps.triage;
        if(!$("opsReportFrom").value){const d=localDay();$("opsReportFrom").value=d.slice(0,7)+"-01";$("opsReportTo").value=d;}
        await loadQueue(true);
      } else if(view==="ops-access")await loadPeople();
    }catch(error){if(token===epoch&&active===view)feedback(view==="intake"?"opsIntakeFeedback":view==="triage"?"opsTriageFeedback":"opsAccessFeedback",error.message,true);}
  }
  function updateDonorMode(){
    if(!$("opsDonorMode"))return;
    const mode=$("opsDonorMode").value;
    visible("opsDonorModeField",!pendingDonation);
    visible("opsPendingSelected",!!pendingDonation);
    visible("opsDonorExisting",!pendingDonation&&mode==="existing");visible("opsDonorNew",!pendingDonation&&mode==="new");
    if($("opsSaveIntake"))$("opsSaveIntake").textContent=pendingDonation?"Confirm receipt & save donation":"Save donation";
  }
  function updateTransferDest(){if($("opsTransferDest"))visible("opsFamilyFields",$("opsTransferDest").value==="Families");}
  function typeOptions(value) {
    const groups=["Beds","Furniture","General Household"];
    return '<option value="">Select item type</option>'+groups.map(group=>'<optgroup label="'+esc(group)+'">'+catalog.filter(x=>x.group===group).map(x=>'<option value="'+esc(x.id)+'" '+(x.id===value?"selected":"")+'>'+esc(x.name)+'</option>').join("")+'</optgroup>').join("");
  }
  function renderLines(){
    $("opsLines").innerHTML=lines.map((l,i)=>{
      const t=catalog.find(x=>x.id===l.type_id);
      return '<div class="ops-item-card" data-ops-line="'+i+'"><div class="bth-ops-heading"><strong>Item '+(i+1)+'</strong><button type="button" class="text-button" data-remove-line="'+i+'" '+(lines.length===1?"disabled":"")+'>Remove</button></div>'+
        '<label class="field"><span>Item type</span><select data-field="type_id">'+typeOptions(l.type_id)+'</select></label>'+
        '<div class="form-grid two-columns ops-item-fields"><label class="field"><span>QR tag</span><input data-field="tag" value="'+esc(l.tag)+'" maxlength="16" placeholder="BTH-…" autocapitalize="characters" spellcheck="false"></label>'+
        '<label class="field"><span>Quantity</span><input data-field="quantity" type="number" min="1" max="'+(t?.mode==="individual"?1:500)+'" value="'+esc(l.quantity)+'" '+(t?.mode==="individual"?"readonly":"")+'></label></div>'+
        '<button class="button button-secondary" data-scan-line="'+i+'" type="button">Scan tag</button>'+
        '<label class="field"><span>Description (optional)</span><input data-field="description" value="'+esc(l.description)+'" maxlength="500" placeholder="e.g. red recliner"></label></div>';
    }).join("");
  }
  function updateLine(event){
    const el=event.target.closest("[data-field]"); if(!el)return;
    const i=Number(el.closest("[data-ops-line]").dataset.opsLine),l=lines[i];if(!l)return;
    const f=el.dataset.field;
    if(f==="quantity")l.quantity=el.value===""?"":Number(el.value);
    else l[f]=f==="tag"?cleanTag(el.value):el.value;
    if(f==="type_id"){
      if(catalog.find(t=>t.id===l.type_id)?.mode==="individual")l.quantity=1;
      renderLines();
    }
  }
  function renderPeopleMatches(target,people,kind){
    $(target).innerHTML=people.length?people.map((p,i)=>'<button type="button" class="button button-secondary ops-person" data-match="'+i+'"><strong>'+esc(p.name)+'</strong><span>'+esc([p.email_hint,p.phone_hint].filter(Boolean).join(" · "))+'</span></button>').join(""):'<p class="muted">No matching records found.</p>';
    $(target).querySelectorAll("[data-match]").forEach(b=>b.addEventListener("click",()=>{
      const p=people[Number(b.dataset.match)];const id=kind==="donor"?"opsDonorSelected":"opsRecipientSelected";
      if(kind==="donor")donor=p;else recipient=p;
      $(id).textContent="Selected: "+p.name;visible(id,true);$(target).replaceChildren();
    }));
  }
  async function findPerson(kind){
    const donorMode=kind==="donor",q=text(donorMode?"opsDonorSearch":"opsRecipientSearch");
    const box=donorMode?"opsDonorResults":"opsRecipientResults";
    if(q.length<2)throw new Error("Enter at least two characters.");
    $(box).textContent="Searching…";
    try{const result=await rpc("bth_ops_search_people",{p_query:q,p_kind:kind});renderPeopleMatches(box,result||[],kind);}
    catch(e){$(box).textContent="Search could not be completed.";throw e;}
  }
  async function saveIntake(){
    if(!caps.intake)return;
    const mode=$("opsDonorMode").value;
    let d={mode};
    if(!pendingDonation&&mode==="existing"){if(!donor)throw new Error("Choose an existing donor.");d.id=donor.id;}
    if(!pendingDonation&&mode==="new"){
      d={mode,first_name:text("opsFirst"),last_name:text("opsLast"),organization:text("opsOrg"),email:text("opsEmail"),phone:text("opsPhone")};
      if(!d.first_name&&!d.last_name&&!d.organization)throw new Error("Enter a donor name or organization.");
      if(d.email&&!$("opsEmail").checkValidity())throw new Error("Enter a valid email address.");
    }
    const items=lines.map(l=>({type_id:l.type_id,tag:cleanTag(l.tag),quantity:Number(l.quantity),description:l.description.trim()}));
    if(!items.length||items.some(l=>!l.type_id||!tagPattern.test(l.tag)||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>500))throw new Error("Choose an item type, valid BTH tag and quantity for every item.");
    if(new Set(items.map(l=>l.tag)).size!==items.length)throw new Error("Each item needs a different QR tag.");
    if(!pendingDonation)requestId ||= uuid();
    feedback("opsIntakeFeedback","Saving donation…");
    const wasPending=!!pendingDonation;
    const receipt=wasPending
      ?await rpc("bth_donor_receive",{p_id:pendingDonation.id,p_items:items,p_notes:text("opsNotes")||null})
      :await rpc("bth_ops_receive",{p_batch_id:requestId,p_donor:d,p_items:items,p_notes:text("opsNotes")||null});
    pendingDonation=null;$("opsPendingSummary")?.replaceChildren();$("opsPendingPhotos")?.replaceChildren();
    lastReceipt=receipt;requestId=null;donor=null;lines=[{type_id:"",tag:"",quantity:1,description:""}];
    for(const id of ["opsDonorSearch","opsFirst","opsLast","opsOrg","opsEmail","opsPhone","opsNotes"])$(id).value="";
    $("opsDonorResults").replaceChildren();visible("opsDonorSelected",false);$("opsDonorMode").value="existing";updateDonorMode();renderLines();
    feedback("opsIntakeFeedback","Donation saved. Items are ready for triage.");
    showReceipt(receipt);
    if(wasPending)try{await loadPending(true);}catch(e){feedback("opsPendingFeedback","Donation saved. Refresh to update this list.",false);}
    try {await loadReceipts();}catch(e){feedback("opsIntakeFeedback","Donation saved. Could not refresh recent receipts.",false);}
  }
  async function issueInvite(){
    if(!caps.intake||!(caps.triage||caps.manage))return;
    const email=text("opsInviteEmail");
    if(!email||!$("opsInviteEmail").checkValidity())throw new Error("Enter the approved donor email.");
    if(issuedInvite&&!window.confirm("Create another invitation? The previous link will remain valid until used, revoked or expired."))return;
    const r=await rpc("bth_donor_issue",{p_email:email});
    if(!/^[0-9a-f]{64}$/.test(r?.token||""))throw new Error("Invalid invitation response.");
    const url=new URL("./donor/",document.baseURI);url.hash="invite="+r.token;
    issuedInvite={id:r.id,url:url.href};$("opsInviteLink").value=issuedInvite.url;
    visible("opsInviteOutput",true);feedback("opsInviteFeedback","Link ready to send privately to the donor.");
  }
  async function copyInvite(){
    if(!issuedInvite)return;
    try{await navigator.clipboard.writeText(issuedInvite.url);feedback("opsInviteFeedback","Link copied. Send it directly to the approved donor.");}
    catch(e){$("opsInviteLink").focus();$("opsInviteLink").select();feedback("opsInviteFeedback","Select and copy the highlighted link.");}
  }
  async function cancelInvite(){
    if(!issuedInvite||!window.confirm("Revoke this donor invitation?"))return;
    await rpc("bth_donor_cancel",{p_id:issuedInvite.id});
    issuedInvite=null;$("opsInviteLink").value="";visible("opsInviteOutput",false);feedback("opsInviteFeedback","Invitation revoked.");
    try{await loadPending(true);}catch(e){feedback("opsPendingFeedback","Refresh the pending list.",true);}
  }
  async function loadPending(resetOffset=false){
    if(!caps.intake||!$("opsPendingResults"))return;
    if(resetOffset)pendingOffset=0;
    const generation=++pendingListGeneration,token=epoch;
    $("opsPendingResults").textContent="Loading pending donations…";
    const rows=await rpc("bth_donor_pending",{p_query:text("opsPendingSearch")||null,p_offset:pendingOffset});
    if(token!==epoch||generation!==pendingListGeneration||active!=="intake")return;
    const data=rows||[];
    $("opsPendingResults").innerHTML=data.length?data.map((d,i)=>'<article class="ops-item-card"><strong>'+esc(d.name)+'</strong><div class="muted">'+esc(formatDate(d.submitted_at))+' · '+esc(d.item_types)+' item type(s) · '+esc(d.photo_count)+' photo(s)</div><button type="button" class="button button-secondary" data-open-pending="'+i+'">Review donation</button>'+((caps.triage||caps.manage)?'<button type="button" class="text-button" data-cancel-pending="'+i+'">Cancel submission</button>':'')+'</article>').join(""):'<p class="muted">No pending donations found.</p>';
    $("opsPendingResults").querySelectorAll("[data-open-pending]").forEach(b=>b.addEventListener("click",()=>operation("pending-open",b,"opsPendingFeedback",()=>openPending(data[Number(b.dataset.openPending)].id))));
    $("opsPendingResults").querySelectorAll("[data-cancel-pending]").forEach(b=>b.addEventListener("click",()=>operation("pending-cancel",b,"opsPendingFeedback",()=>cancelPending(data[Number(b.dataset.cancelPending)].id))));
    visible("opsPendingPrevious",pendingOffset>0);visible("opsPendingNext",data.length===25);feedback("opsPendingFeedback");
  }
  function clearPending(){
    pendingDonation=null;requestId=null;donor=null;
    lines=[{type_id:"",tag:"",quantity:1,description:""}];
    for(const id of ["opsDonorSearch","opsFirst","opsLast","opsOrg","opsEmail","opsPhone","opsNotes"])$(id).value="";
    $("opsDonorResults").replaceChildren();visible("opsDonorSelected",false);$("opsDonorMode").value="existing";
    $("opsPendingSummary").replaceChildren();$("opsPendingPhotos").replaceChildren();updateDonorMode();renderLines();
  }
  async function openPending(id){
    if(pendingDonation?.id===id)return;
    if((pendingDonation||donor||requestId||lines.some(l=>l.type_id||l.tag||l.description)||["opsFirst","opsLast","opsOrg","opsEmail","opsPhone","opsNotes"].some(k=>text(k)))&&!window.confirm("Replace the current unsaved intake draft with this submitted donation?"))return;
    const d=await rpc("bth_donor_detail",{p_id:id});
    if(active!=="intake")return;
    clearPending();pendingDonation=d;
    const p=d.donor; const name=[p.first_name,p.last_name].filter(Boolean).join(" ");
    $("opsPendingSummary").innerHTML='<strong>'+esc(name)+'</strong><div>'+esc(p.organization||"")+'</div><div style="overflow-wrap:anywhere">'+esc(p.email||"")+'</div><div>'+esc(p.phone||"")+'</div><div class="muted">Signed: '+esc(d.signature)+'</div><div class="muted">Verify the items below against the actual donation before assigning tags.</div>';
    $("opsNotes").value=d.note||"";
    lines=(d.items||[]).flatMap(x=>{
      const t=catalog.find(c=>c.id===x.type_id);
      const isIndividual=t?t.mode==="individual":x.mode==="individual";
      const desc=t?x.description||"":("Requested: "+x.name+" "+(x.description||"")).slice(0,500);
      return Array.from({length:isIndividual?Number(x.quantity):1},()=>({type_id:t?.id||"",tag:"",quantity:isIndividual?1:Number(x.quantity),description:desc}));
    });
    if(!lines.length)lines=[{type_id:"",tag:"",quantity:1,description:""}];
    updateDonorMode();renderLines();feedback("opsIntakeFeedback","Verify actual items and scan or enter each QR tag before confirming receipt.");
    $("opsPendingSelected").scrollIntoView({behavior:"smooth",block:"start"});
    for(const [i,path] of (d.photos||[]).entries()){
      const btn=document.createElement("button");btn.type="button";btn.className="button button-secondary";btn.textContent="View donor photo "+(i+1);
      btn.addEventListener("click",()=>operation("pending-photo",btn,"opsIntakeFeedback",async()=>{
        if(pendingDonation?.id!==id)return;
        const token=epoch;
        const r=await window.BTH_STATE.supabase.storage.from("bth-donor-photos").createSignedUrl(path,120);
        if(token!==epoch||pendingDonation?.id!==id)return;
        if(r.error||!r.data?.signedUrl)throw new Error("Photo unavailable.");
        const url=new URL(r.data.signedUrl);
        if(url.protocol!=="https:")throw new Error("Invalid photo URL.");
        const a=document.createElement("a");a.href=url.href;a.target="_blank";a.rel="noopener noreferrer";a.className="button button-secondary";a.textContent="Open photo "+(i+1)+" (expires in 2 minutes)";btn.after(a); 
      }));
      $("opsPendingPhotos").append(btn);
    }
  }
  async function cancelPending(id){
    if(!(caps.triage||caps.manage)||!window.confirm("Cancel this submission? No inventory will be created."))return;
    await rpc("bth_donor_cancel",{p_id:id});if(pendingDonation?.id===id)clearPending();await loadPending(true);
    feedback("opsPendingFeedback","Submission cancelled.");
  }
  async function loadReceipts(){
    const data=await rpc("bth_ops_recent_receipts");
    $("opsReceipts").innerHTML=data.length?data.map((r,i)=>'<div class="ops-item-card"><div class="bth-ops-heading"><div><strong>'+esc(r.donor_name)+'</strong><div class="muted">'+esc(formatDate(r.received_at))+' · '+esc(r.items.reduce((n,x)=>n+Number(x.quantity),0))+' units</div></div><button class="button button-secondary" data-receipt="'+i+'" type="button">Receipt</button></div></div>').join(""):'<p class="muted">No donations recorded yet.</p>';
    $("opsReceipts").querySelectorAll("[data-receipt]").forEach(b=>b.addEventListener("click",()=>showReceipt(data[Number(b.dataset.receipt)])));
  }
  function showPrint(title,html,mailto=null){
    $("opsPrintTitle").textContent=title;$("opsPrintPreview").innerHTML=html;$("opsPrintSheet").innerHTML=html;
    const mail=$("opsEmailReceipt");mail.classList.toggle("is-hidden",!mailto);
    if(mailto)mail.href=mailto;else mail.removeAttribute("href");
    const d=$("opsPrintDialog");if(!d.open)d.showModal();
  }
  function showReceipt(r){
    const body='<div class="ops-receipt"><h1>Bless This Home</h1><h2>Donation acknowledgment</h2><p>Received: '+esc(formatDate(r.received_at))+'</p><p>Donor: '+esc(r.donor_name)+'</p><table><thead><tr><th>Item</th><th>Quantity</th></tr></thead><tbody>'+r.items.map(x=>'<tr><td>'+esc(x.name)+(x.description?' — '+esc(x.description):'')+'</td><td>'+esc(x.quantity)+'</td></tr>').join("")+'</tbody></table><p>Thank you for your donation to Bless This Home.</p><p>This acknowledgment lists the items recorded at intake. No estimated value is included.</p><p>Reference: '+esc(r.id)+'</p></div>';
    const mailBody="Thank you for your donation to Bless This Home.\n\nReceived: "+formatDate(r.received_at)+"\n"+r.items.map(x=>x.quantity+" × "+x.name+(x.description?" — "+x.description:"")).join("\n")+"\n\nReference: "+r.id;
    const mail=r.donor_email?"mailto:"+encodeURIComponent(r.donor_email)+"?subject="+encodeURIComponent("Bless This Home donation acknowledgment")+"&body="+encodeURIComponent(mailBody):null;
    showPrint("Donation acknowledgment",body,mail);
  }
  async function printTags(reprint){
    if(!window.BTHQRCode?.toDataURL)throw new Error("QR printing is unavailable. Refresh the app.");
    if(!reprint&&(!Number.isInteger(Number(text("opsTagCount")))||Number(text("opsTagCount"))<1||Number(text("opsTagCount"))>100))throw new Error("Choose 1–100 tags.");
    const codes=await rpc(reprint?"bth_ops_unused_tags":"bth_ops_generate_tags",reprint?{}:{p_count:Number(text("opsTagCount"))});
    if(!codes.length){feedback("opsTagsFeedback","No unused tags found.");return;}
    feedback("opsTagsFeedback","Preparing labels…");
    const images=await Promise.all(codes.map(async c=>({code:c,url:await window.BTHQRCode.toDataURL(c,{width:220,margin:2,errorCorrectionLevel:"M"})})));
    const labels='<div class="ops-label-grid">'+images.map(x=>'<div class="ops-label"><img src="'+esc(x.url)+'" alt="QR tag '+esc(x.code)+'"><strong>'+esc(x.code)+'</strong><span>Bless This Home</span></div>').join("")+'</div>';
    showPrint("QR labels",labels);feedback("opsTagsFeedback",codes.length+" labels ready to print.");
  }
  function stopCamera(){
    scannerGeneration++;cancelAnimationFrame(frame);frame=0;
    if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
    const v=$("opsCameraVideo");if(v)v.srcObject=null;
    scannerCallback=null;
    if($("opsCameraDialog")?.open)$("opsCameraDialog").close();
  }
  function useCameraTag(value){
    const c=cleanTag(value);
    if(!tagPattern.test(c)){feedback("opsCameraFeedback","Enter a complete BTH tag.",true);return;}
    const cb=scannerCallback;stopCamera();if(cb)cb(c);
  }
  async function scan(cb){
    stopCamera();const generation=++scannerGeneration;scannerCallback=cb;
    $("opsCameraManual").value="";feedback("opsCameraFeedback","Opening camera…");$("opsCameraDialog").showModal();
    if(!navigator.mediaDevices?.getUserMedia||typeof window.BTHQRScanner!=="function"){feedback("opsCameraFeedback","Camera scanning is unavailable. Enter the tag manually.",true);return;}
    try {
      const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
      if(generation!==scannerGeneration){next.getTracks().forEach(t=>t.stop());return;}
      stream=next;const v=$("opsCameraVideo");v.srcObject=stream;await v.play();
      if(generation!==scannerGeneration)return;
      feedback("opsCameraFeedback","Hold the printed QR code in view.");
      const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});let last=0;
      const tick=now=>{
        if(generation!==scannerGeneration||!stream)return;
        if(now-last>120&&v.readyState>=2&&v.videoWidth){
          last=now;const scale=Math.min(1,640/v.videoWidth);canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
          try{ctx.drawImage(v,0,0,canvas.width,canvas.height);const a=ctx.getImageData(0,0,canvas.width,canvas.height);const decoded=window.BTHQRScanner(a.data,a.width,a.height,{inversionAttempts:"dontInvert"});if(decoded&&tagPattern.test(cleanTag(decoded.data))){useCameraTag(decoded.data);return;}}
          catch(e){feedback("opsCameraFeedback","Could not read camera. Use manual entry.",true);}
        }
        frame=requestAnimationFrame(tick);
      };frame=requestAnimationFrame(tick);
    }catch(error){if(generation===scannerGeneration)feedback("opsCameraFeedback","Camera unavailable or permission denied. Enter the tag manually.",true);}
  }
  function destinationLabel(destination){
    return destination==="Families"?"Warehouse – Families":destination;
  }
  function stateLabel(x){
    if(x.transferred_at)return x.destination==="Families"?"Distributed to family":"Transferred to "+destinationLabel(x.destination);
    return destinationLabel(x.destination)||"Awaiting triage";
  }
  // Accumulate scanned records explicitly. Never alter inventory on a scan.
  async function addScannedTag(code){
    const token=epoch,load=++pendingViewLoad;
    const records=await rpc("bth_ops_items",{p_status:"all",p_query:code,p_limit:10,p_offset:0});
    if(token!==epoch||load!==pendingViewLoad||active!=="triage")return;
    const row=(records||[]).find(x=>x.tag===code);
    if(!row)throw new Error("Tag not found or not accessible.");
    if(row.transferred_at)throw new Error("This tag has already left the warehouse.");
    if(!scanBatch){queue=[];selected.clear();scanBatch=true;}
    if(!queue.some(x=>x.tag===code)&&queue.length>=100)throw new Error("Confirm or clear this batch before adding more tags.");
    queue=queue.filter(x=>x.tag!==code).concat(row);
    selected.add(code);
    $("opsItemSearch").value="";
    $("opsItemCount").textContent=queue.length+" scanned tag(s)";
    visible("opsClearScanBatch",true);visible("opsPrevious",false);visible("opsNext",false);
    renderQueue();feedback("opsTriageFeedback","Tag selected: "+code);
  }
  function selectedRows(){return queue.filter(x=>selected.has(x.tag)&&!x.transferred_at);}
  function updateSelection(){
    if(!$("opsSelectionCount"))return;
    const rows=selectedRows(),n=rows.length;
    $("opsSelectionCount").textContent=n+" selected";
    $("opsSelectAll").checked=queue.some(x=>!x.transferred_at)&&queue.filter(x=>!x.transferred_at).every(x=>selected.has(x.tag));
    document.querySelectorAll("[data-ops-assign]").forEach(b=>b.disabled=!n||!caps.triage||busy.has("assign")||busy.has("transfer")||busy.has("scan")||busy.has("queue"));
    $("opsClearAssignment").disabled=!n||!caps.triage||busy.has("assign")||busy.has("transfer")||busy.has("scan")||busy.has("queue");
    $("opsConfirmTransfer").disabled=!n||!caps.transfer||busy.has("assign")||busy.has("transfer")||busy.has("scan")||busy.has("queue");
  }
  async function loadQueue(resetOffset=false){
    if(resetOffset)offset=0;const token=epoch,load=++pendingViewLoad;
    scanBatch=false;visible("opsClearScanBatch",false);queue=[];
    selected.clear();updateSelection();$("opsQueue").textContent="Loading items…";
    const rows=await rpc("bth_ops_items",{p_status:$("opsFilter").value,p_query:text("opsItemSearch")||null,p_limit:100,p_offset:offset});
    if(token!==epoch||load!==pendingViewLoad)return;queue=rows||[];
    $("opsItemCount").textContent=queue.length?"Showing "+(offset+1)+"–"+(offset+queue.length):"No matching items";
    visible("opsPrevious",offset>0);visible("opsNext",queue.length===100);
    renderQueue();
  }
  function renderQueue(){
    $("opsQueue").innerHTML=queue.length?queue.map(x=>'<article class="ops-item-card ops-queue-card"><div class="bth-ops-heading"><div><strong>'+esc(x.name)+'</strong><div class="muted ops-tag-text">'+esc(x.tag)+' · '+esc(x.quantity)+' unit'+(Number(x.quantity)===1?'':'s')+'</div></div><span class="ops-state '+(x.transferred_at?'ops-state-done':x.destination?'ops-state-assigned':'ops-state-waiting')+'">'+esc(stateLabel(x))+'</span></div>'+
      (x.description?'<div>'+esc(x.description)+'</div>':'')+'<div class="muted">Received '+esc(formatDate(x.received_at))+(x.donor_name?' · '+esc(x.donor_name):'')+'</div>'+
      (x.transferred_at?'<span class="muted">Transferred '+esc(formatDate(x.transferred_at))+'</span>':'<label class="bth-ops-check"><input type="checkbox" data-ops-check="'+esc(x.tag)+'" '+(selected.has(x.tag)?"checked":"")+'> Select item</label>')+'</article>').join(""):'<p class="muted">No items match this filter.</p>';
    updateSelection();
  }
  function selectionPayload(){return selectedRows().map(x=>({tag:x.tag,version:x.version}));}
  async function assign(destination){
    const items=selectionPayload();if(!items.length)throw new Error("Select at least one item.");
    await rpc("bth_ops_assign",{p_items:items,p_destination:destination});
    feedback("opsTriageFeedback",destination?"Destination assigned. Stock remains unchanged.":"Items returned to triage.");
    await loadQueue(false);
  }
  async function transfer(){
    const rows=selectedRows(),destination=$("opsTransferDest").value;
    if(!rows.length)throw new Error("Select items to transfer.");
    if(rows.some(r=>r.destination!==destination))throw new Error("Every selected item must already be assigned to "+destinationLabel(destination)+".");
    if(destination==="Families"&&!recipient)throw new Error("Select the family recipient.");
    const program=destination==="Families"?$("opsFamilyProgram")?.value:null;
    if(destination==="Families"&&!["Abundance Giving","Full Setup"].includes(program))throw new Error("Select the family program.");
    const payload={p_items:rows.map(r=>({tag:r.tag,version:r.version})),p_destination:destination,p_recipient_id:destination==="Families"?recipient.id:null,p_notes:text("opsTransferNote")||null,p_family_program:program};
    if(!window.confirm("Confirm "+rows.reduce((n,r)=>n+Number(r.quantity),0)+" unit(s) physically left for "+(program||destination)+"? This will deduct stock."))return;
    const key=JSON.stringify(payload);if(!transferRetry||transferRetry.key!==key)transferRetry={key,id:uuid()};
    await rpc("bth_ops_transfer_program",{p_request_id:transferRetry.id,...payload});transferRetry=null;recipient=null;visible("opsRecipientSelected",false);$("opsRecipientResults").replaceChildren();$("opsRecipientSearch").value="";$("opsTransferNote").value="";if($("opsFamilyProgram"))$("opsFamilyProgram").value="";
    feedback("opsTriageFeedback","Transfer recorded. Inventory and distribution history updated.");await loadQueue(false);
  }
    async function report(){
    const result=$("opsReportResult");
    result.replaceChildren();

    const f=text("opsReportFrom"),t=text("opsReportTo");
    if(!f||!t||f>t)throw new Error("Choose a valid date range.");

    const r=await rpc("bth_ops_report",{p_from:f,p_to:t});

    const denom=Number(r.received)-Number(r.store_assigned)-Number(r.consignment_assigned);
    const pct=denom>0?(100*Number(r.families_transferred)/denom).toFixed(1)+"%":"—";

    const entries=[
      ["Received",r.received],
      ["Assigned to store",r.store_assigned],
      ["Assigned to consignment",r.consignment_assigned],
      ["Family-eligible (including unassigned)",denom],
      ["Actually distributed to families",r.families_transferred],
      ["Abundance Giving",r.abundance_transferred??"—"],
      ["Full Setup",r.full_setup_transferred??"—"],
      ["Unclassified family distributions",r.unclassified_family_transferred??"—"],
      ["Awaiting triage",r.unassigned]
    ];

    const generated=formatDate(new Date())+" ET";

    const note="Based on tagged intake received in the selected dates, with transfers recorded as of report generation. Bags/boxes count as units."+(Number(r.unassigned)>0?" Provisional until all items are assigned.":"");

    const reportRows=[
      ["Received from",f],
      ["Received through",t],
      ["Report generated",generated],
      ["Family distribution rate",pct],
      ...entries,
      ["Notes",note]
    ];

    function currentDates(){
      if(text("opsReportFrom")===f&&text("opsReportTo")===t)return true;

      feedback("opsTriageFeedback","Date range changed. Run the report again before exporting.",true);
      return false;
    }

    if(!currentDates())return;

    result.innerHTML=
      '<p class="muted">'+esc(f)+' through '+esc(t)+' · Generated '+esc(generated)+'</p>'+
      '<div class="ops-report-number"><strong>'+esc(pct)+'</strong><span>Family distribution rate</span></div>'+
      '<dl class="ops-report-list">'+entries.map(x=>'<div><dt>'+esc(x[0])+'</dt><dd>'+esc(x[1])+'</dd></div>').join("")+'</dl>'+
      '<p class="muted">'+esc(note)+'</p>'+
      '<div class="bth-ops-actions">'+
      '<button class="button button-secondary" id="opsReportExportCsv" type="button">Export CSV</button>'+
      '<button class="button button-secondary" id="opsReportPrint" type="button">Print / Save PDF</button>'+
      '</div>';

    $("opsReportExportCsv").addEventListener("click",()=>{
      if(!currentDates())return;

      const quote=v=>'"'+String(v??"").replace(/"/g,'""')+'"';

      const csv=[["Metric","Value"],...reportRows]
        .map(row=>row.map(quote).join(","))
        .join("\r\n");

      const blob=new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8;"});
      const url=URL.createObjectURL(blob);

      const a=document.createElement("a");
      a.href=url;
      a.download="BTH-family-distribution-"+f+"-to-"+t+".csv";

      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(()=>URL.revokeObjectURL(url),30000);
    });

    $("opsReportPrint").addEventListener("click",()=>{
      if(!currentDates())return;

      const html='<div class="ops-receipt"><h1>Bless This Home</h1>'+
        '<h2>Family distribution report</h2><p><strong>Family distribution rate: '+esc(pct)+'</strong></p>'+
        '<p>Received '+esc(f)+' through '+esc(t)+' · Generated '+esc(generated)+'</p>'+
        '<table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>'+
        entries.map(x=>'<tr><td>'+esc(x[0])+'</td><td>'+esc(x[1])+'</td></tr>').join("")+
        '</tbody></table><p>'+esc(note)+'</p></div>';

      showPrint("Family distribution report",html);
    });
  }
  async function loadPeople(){
    const [people,mappings]=await Promise.all([rpc("bth_ops_people"),rpc("bth_ops_catalog_admin")]);
    $("opsPeople").innerHTML=people.length?people.map((p,i)=>'<article class="ops-item-card" data-person="'+i+'"><strong>'+esc(p.name)+'</strong><span class="muted">'+esc(p.email)+'</span>'+
      (p.manage?'<p class="muted">Operational manager — full access</p>':'<div class="ops-permissions">'+[["intake","Donation intake"],["triage","Triage"],["transfer","Transfers"]].map(x=>'<label class="bth-ops-check"><input type="checkbox" data-cap="'+x[0]+'" '+(p[x[0]]?"checked":"")+'> '+x[1]+'</label>').join("")+'</div><button class="button button-secondary" type="button" data-save-person="'+i+'">Save permissions</button>')+'</article>').join(""):'<p class="muted">No active accounts found.</p>';
    $("opsPeople").querySelectorAll("[data-save-person]").forEach(btn=>btn.addEventListener("click",()=>operation("permissions",btn,"opsAccessFeedback",async()=>{
      const i=Number(btn.dataset.savePerson),card=btn.closest("[data-person]"),p=people[i];
      await rpc("bth_ops_set_permissions",{p_profile_id:p.id,p_intake:card.querySelector('[data-cap="intake"]').checked,p_triage:card.querySelector('[data-cap="triage"]').checked,p_transfer:card.querySelector('[data-cap="transfer"]').checked});
      feedback("opsAccessFeedback","Permissions saved for "+p.name+". Changes apply on next sign-in.");})));
    const ambiguous=mappings.filter(x=>x.candidates.length>1);
    $("opsMappings").innerHTML=ambiguous.length?ambiguous.map((m,i)=>'<div class="ops-item-card"><strong>'+esc(m.name)+'</strong><select aria-label="Stock mapping for '+esc(m.name)+'" data-map="'+i+'"><option value="">Choose inventory record</option>'+m.candidates.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===m.stock_item_id?"selected":"")+'>'+esc([c.name,c.sku,c.location,"Qty "+c.quantity].filter(Boolean).join(" · "))+'</option>').join("")+'</select><button class="button button-secondary" data-save-map="'+i+'" type="button">Save mapping</button></div>').join(""):'<p class="muted">No ambiguous inventory mappings.</p>';
    $("opsMappings").querySelectorAll("[data-save-map]").forEach(btn=>btn.addEventListener("click",()=>operation("mapping",btn,"opsAccessFeedback",async()=>{
      const i=Number(btn.dataset.saveMap),value=$("opsMappings").querySelector('[data-map="'+i+'"]').value;if(!value)throw new Error("Choose a stock record.");
      await rpc("bth_ops_map_stock",{p_type_id:ambiguous[i].id,p_inventory_item_id:value});feedback("opsAccessFeedback","Inventory mapping saved.");})));
  }
  function wire(){
    if(wired)return;wired=true;
    const bind=(id,event,fn)=>$(id)?.addEventListener(event,fn);
    const action=(id,key,fb,fn)=>bind(id,"click",()=>operation(key,$(id),fb,fn));
    // Reset only after the existing auth code has actually hidden the app.
    const shell=$("appShell");
    if(shell)new MutationObserver(()=>{if(shell.classList.contains("is-hidden"))reset();}).observe(shell,{attributes:true,attributeFilter:["class"]});
    bind("opsDonorMode","change",()=>{donor=null;visible("opsDonorSelected",false);$("opsDonorResults").replaceChildren();updateDonorMode();});
    bind("opsDonorSearch","input",()=>{donor=null;visible("opsDonorSelected",false);});
    bind("opsRecipientSearch","input",()=>{recipient=null;visible("opsRecipientSelected",false);});
    bind("opsTransferDest","change",updateTransferDest);
    action("opsDonorFind","donor-search","opsIntakeFeedback",()=>findPerson("donor"));
    action("opsFindRecipient","recipient-search","opsTriageFeedback",()=>findPerson("recipient"));
    bind("opsDonorSearch","keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("opsDonorFind").click();}});
    bind("opsRecipientSearch","keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("opsFindRecipient").click();}});
    bind("opsNewLine","click",()=>{if(lines.length<100){lines.push({type_id:"",tag:"",quantity:1,description:""});renderLines();}});
    bind("opsLines","input",updateLine);
    bind("opsLines","change",e=>{if(e.target.dataset.field==="type_id")updateLine(e);});
    bind("opsLines","click",e=>{
      const remove=e.target.closest("[data-remove-line]"),scanButton=e.target.closest("[data-scan-line]");
      if(remove&&lines.length>1){lines.splice(Number(remove.dataset.removeLine),1);renderLines();}
      if(scanButton){const index=Number(scanButton.dataset.scanLine);void scan(code=>{if(lines[index]){lines[index].tag=code;renderLines();}});}
    });
    action("opsIssueInvite","invitation","opsInviteFeedback",issueInvite);
    action("opsCopyInvite","copy-invitation","opsInviteFeedback",copyInvite);
    action("opsCancelInvite","invitation","opsInviteFeedback",cancelInvite);
    action("opsPendingFind","pending-list","opsPendingFeedback",()=>loadPending(true));
    action("opsPendingRefresh","pending-list","opsPendingFeedback",()=>loadPending(true));
    action("opsPendingPrevious","pending-list","opsPendingFeedback",async()=>{pendingOffset=Math.max(0,pendingOffset-25);await loadPending();});
    action("opsPendingNext","pending-list","opsPendingFeedback",async()=>{pendingOffset+=25;await loadPending();});
    bind("opsPendingSearch","keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("opsPendingFind").click();}});
    bind("opsPendingClear","click",()=>{if(!busy.has("receive")&&!busy.has("pending-open")&&!busy.has("pending-cancel")&&window.confirm("Discard this unsaved intake draft? The donor submission remains pending."))clearPending();});
    action("opsSaveIntake","receive","opsIntakeFeedback",saveIntake);
    action("opsRefreshReceipts","receipts","opsIntakeFeedback",loadReceipts);
    action("opsPrintTags","tags","opsTagsFeedback",()=>printTags(false));
    action("opsUnusedTags","tags","opsTagsFeedback",()=>printTags(true));
    bind("opsCameraClose","click",stopCamera);bind("opsCameraUse","click",()=>useCameraTag(text("opsCameraManual")));
    bind("opsCameraDialog","close",()=>{if(stream||scannerCallback)stopCamera();});document.addEventListener("visibilitychange",()=>{if(document.hidden)stopCamera();});
    bind("opsPrintClose","click",()=>$("opsPrintDialog").close());bind("opsPrintNow","click",()=>{document.body.classList.add("bth-ops-printing");try{window.print();}finally{document.body.classList.remove("bth-ops-printing");}});
    action("opsSearchItems","queue","opsTriageFeedback",()=>loadQueue(true));
    bind("opsItemSearch","keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("opsSearchItems").click();}});
    bind("opsFilter","change",()=>$("opsSearchItems").click());
    bind("opsScanSearch","click",()=>{if(!busy.has("queue")&&!busy.has("scan")&&!busy.has("assign")&&!busy.has("transfer"))void scan(code=>void operation("scan",$("opsScanSearch"),"opsTriageFeedback",()=>addScannedTag(code)));});
    action("opsClearScanBatch","queue","opsTriageFeedback",()=>loadQueue(true));
    action("opsPrevious","queue","opsTriageFeedback",async()=>{offset=Math.max(0,offset-100);await loadQueue(false);});
    action("opsNext","queue","opsTriageFeedback",async()=>{offset+=100;await loadQueue(false);});
    bind("opsQueue","change",e=>{const c=e.target.closest("[data-ops-check]");if(c){if(c.checked)selected.add(c.dataset.opsCheck);else selected.delete(c.dataset.opsCheck);updateSelection();}});
    bind("opsSelectAll","change",e=>{selected=new Set(e.target.checked?queue.filter(x=>!x.transferred_at).map(x=>x.tag):[]);renderQueue();});
    document.querySelectorAll("[data-ops-assign]").forEach(b=>b.addEventListener("click",()=>operation("assign",b,"opsTriageFeedback",()=>assign(b.dataset.opsAssign))));
    action("opsClearAssignment","assign","opsTriageFeedback",()=>assign(null));
    action("opsConfirmTransfer","transfer","opsTriageFeedback",transfer);
    action("opsReportRun","report","opsTriageFeedback",report);
    action("opsReloadPeople","people","opsAccessFeedback",loadPeople);
  }
  window.BTHOps=Object.freeze({isOpsView,canOpen,reset,initialize,enterView,leaveView});
})();
