(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  // Separate anonymous client; never reuse or persist the Hub's authenticated session.
  const token=new URLSearchParams(location.hash.slice(1)).get("invite")||"";
  let client, catalog=[], uploadKey="", uploaded=new Set(), busy=false;
  const bucket="bth-donor-photos", form=$("donorForm");
  const status=x=>$("donorStatus").textContent=x;
  const error=x=>$("donorError").textContent=x;
  const val=id=>$(id).value.trim();
  async function rpc(name,args){const r=await client.rpc(name,args);if(r.error)throw r.error;return r.data;}
  function addItem(){
    if($("donorItems").children.length>=100)return;
    const card=document.createElement("div");card.className="donor-item";
    card.innerHTML='<div class="donor-item-head"><strong>Item</strong><button class="donor-secondary" type="button" data-remove>Remove</button></div><label>Item type<select data-type required><option value="">Select item type</option></select></label><label>Quantity<input data-qty type="number" min="1" max="500" value="1" required></label><label>Description (optional)<input data-desc maxlength="500" placeholder="e.g. blue sofa"></label>';
    const select=card.querySelector("[data-type]");
    for(const group of ["Beds","Furniture","General Household"]){
      const el=document.createElement("optgroup");el.label=group;
      catalog.filter(x=>x.group===group).forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name;el.append(o);});select.append(el);
    }
    card.querySelector("[data-remove]").addEventListener("click",()=>card.remove());$("donorItems").append(card);
  }
  function done(){form.hidden=true;status("Thank you! Your donation information was submitted. Our intake team will confirm the items when they arrive.");history.replaceState(null,"",location.pathname);}
  async function jpeg(file){
    if(file.size>25*1024*1024)throw Error("Choose a photo smaller than 25 MB.");
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      const scale=Math.min(1,1200/Math.max(img.width,img.height));
      if(!img.width||!img.height)throw Error("Invalid image");
      const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
      const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.78));
      if(!blob||blob.size>2097152)throw Error("Photo could not be compressed. Try a smaller JPEG.");return blob;
    }finally{URL.revokeObjectURL(url);}
  }
  function photoCount(){ $("photoStatus").textContent=uploaded.size?uploaded.size+" photo(s) uploaded. Existing uploads will be included.":""; }
  async function submit(e){
    e.preventDefault();if(busy||!form.reportValidity())return;
    busy=true;error("");$("submitDonor").textContent="Submitting…";
    const controls=[...form.querySelectorAll("input,textarea,select,button")].map(el=>[el,el.disabled]);controls.forEach(([el])=>el.disabled=true);
    try{
      const items=[...$("donorItems").children].map(c=>({type_id:c.querySelector("[data-type]").value,quantity:Number(c.querySelector("[data-qty]").value),description:c.querySelector("[data-desc]").value.trim()}));
      const lines=items.reduce((n,x)=>n+(catalog.find(t=>t.id===x.type_id)?.mode==="individual"?x.quantity:1),0);
      if(lines>100)throw Error("Please use a separate invitation for more than 100 individual items or lots.");
      const files=[...$("photos").files];
      // A prior partial upload may have succeeded. Reload state before choosing available slots.
      const latest=await rpc("bth_donor_open",{p_token:token});
      if(latest.status==="submitted"){done();return;}
      uploaded=new Set(latest.uploaded||[]);
      if(uploaded.size+files.length>3)throw Error("Up to three photos total. Clear the file selection to submit previously uploaded photos.");
      for(const f of files){
        const slot=[1,2,3].find(i=>!uploaded.has(uploadKey+"/"+i+".jpg"));
        const path=uploadKey+"/"+slot+".jpg";
        const blob=await jpeg(f);
        const r=await client.storage.from(bucket).upload(path,blob,{contentType:"image/jpeg",upsert:false,cacheControl:"60"});
        if(r.error)throw Error("Photo upload did not finish. You may clear the photo selection and retry; uploaded photos are retained.");
        uploaded.add(path);photoCount();
      }
      $("photos").value="";
      await rpc("bth_donor_submit",{p_token:token,p_donor:{first_name:val("firstName"),last_name:val("lastName"),organization:val("organization"),email:val("email"),phone:val("phone")},p_items:items,p_signature:val("signature"),p_note:val("donorNote")||null});
      done();
    }catch(err){error(err.message||"Unable to submit. Please try again.");}
    finally{busy=false;$("submitDonor").textContent="Submit donation";controls.forEach(([el,d])=>el.disabled=d);}
  }
  async function init(){
    if(!/^[0-9a-f]{64}$/.test(token)){status("This page requires an approved donation invitation from Bless This Home. Please contact the donation team.");return;}
    try{
      if(!window.BTH_CONFIG||!window.supabase)throw Error("Service unavailable");
      client=window.supabase.createClient(BTH_CONFIG.supabaseUrl,BTH_CONFIG.supabaseAnonKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
      const data=await rpc("bth_donor_open",{p_token:token});
      if(data.status==="submitted"){done();return;}
      catalog=data.catalog||[];uploadKey=data.upload_key;uploaded=new Set(data.uploaded||[]);photoCount();
      form.hidden=false;status("Thank you for thinking of Bless This Home. Please complete your approved donation form.");
      $("addItem").addEventListener("click",addItem);form.addEventListener("submit",submit);
    }catch(e){status("This invitation is unavailable or expired. Please contact Bless This Home for a new link.");}
  }
  void init();
})();
