(() => {
  "use strict";

  const cfg = window.SQUAD_CONFIG || {};
  const BUCKET = "player-avatars";
  const MAX_SIZE = 3 * 1024 * 1024;

  let db;
  let currentUser;
  let profileMap = new Map();
  let observer;
  let refreshing = false;

  const $ = id => document.getElementById(id);

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c =>
({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  })[c]);

  function addStyles() {
    if ($("scAvatarStyles")) return;

    const style = document.createElement("style");
    style.id = "scAvatarStyles";
    style.textContent = `
      .sc-avatar {
        width: 48px;
        height: 48px;
        min-width: 48px;
        border-radius: 50%;
        object-fit: cover;
        border: 2px solid var(--lime, #c5f36b);
        background: #14251b;
      }
      .sc-avatar-small {
        width: 36px;
        height: 36px;
        min-width: 36px;
      }
      .sc-avatar-profile {
        width: 86px;
        height: 86px;
        min-width: 86px;
      }
      .sc-avatar-placeholder {
        display: grid;
        place-items: center;
        color: var(--lime, #c5f36b);
        font-weight: 800;
        font-size: 17px;
      }
      .sc-profile-card {
        display: flex;
        align-items: center;
        gap: 18px;
        flex-wrap: wrap;
        background: var(--panel, #101d16);
        border: 1px solid var(--line, #263b2e);
        border-radius: 15px;
        padding: 18px;
        margin: 18px 0;
      }
      .sc-profile-details {
        flex: 1;
        min-width: 180px;
      }
      .sc-profile-details h3 {
        margin: 0 0 5px;
        font-family: "Barlow Condensed", sans-serif;
        font-size: 24px;
      }
      .sc-profile-details p {
        margin: 0;
        color: var(--muted, #9ba99e);
        font-size: 12px;
      }
      .sc-avatar-upload {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .sc-avatar-upload input {
        max-width: 220px;
        font-size: 11px;
      }
      .sc-avatar-status {
        width: 100%;
        font-size: 12px;
        color: var(--lime, #c5f36b);
      }
      .sc-player-identity {
        display: flex;
        align-items: center;
        gap: 11px;
        min-width: 180px;
      }
      .sc-player-identity > div {
        min-width: 0;
      }
      .sc-player-identity h4 {
        margin: 0 0 4px;
      }
    `;
    document.head.appendChild(style);
  }

  function avatarMarkup(url, name, size = "") {
    const initials = String(name || "P")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(x => x[0] || "")
      .join("")
      .toUpperCase();

    if (url) {
      return `<img class="sc-avatar ${size}" src="${escapeHTML(url)}"
        alt="${escapeHTML(name || "Player")}"
        loading="lazy"
        onerror="this.outerHTML='<span class=&quot;sc-avatar
sc-avatar-placeholder ${size}&quot;>${escapeHTML(initials)}</span>'">`;
    }

    return `<span class="sc-avatar sc-avatar-placeholder ${size}">
      ${escapeHTML(initials)}
    </span>`;
  }

  async function loadOwnProfile() {
    const { data, error } = await db
      .from("sc_profiles")
      .select("user_id,full_name,department,position,avatar_url")
      .eq("user_id", currentUser.id)
      .maybeSingle();

    if (error) throw error;
    return data || {};
  }

  function installProfileCard(profile) {
    const dashboard = $("dashboardScreen");
    const welcome = dashboard?.querySelector(".welcome-panel");

    if (!dashboard || !welcome) return;

    let card = $("scProfileCard");

    if (!card) {
      card = document.createElement("section");
      card.id = "scProfileCard";
      card.className = "sc-profile-card";
      welcome.insertAdjacentElement("afterend", card);
    }

    const name = profile.full_name || currentUser.email;
    const department = profile.department || "University of Arusha";

    card.innerHTML = `
      ${avatarMarkup(profile.avatar_url, name, "sc-avatar-profile")}
      <div class="sc-profile-details">
        <h3>${escapeHTML(name)}</h3>
        <p>${escapeHTML(department)} · Your player identity</p>
      </div>
      <div class="sc-avatar-upload">
        <label>
          <span class="muted">Change display picture</span>
          <input id="scAvatarFile" type="file"
            accept="image/jpeg,image/png,image/webp">
        </label>
        <button id="scAvatarUpload" class="small-btn" type="button">
          UPLOAD PHOTO
        </button>
      </div>
      <div id="scAvatarStatus" class="sc-avatar-status" role="status"></div>
    `;

    $("scAvatarUpload").addEventListener("click", uploadAvatar);
  }

  async function uploadAvatar() {
    const file = $("scAvatarFile")?.files?.[0];
    const status = $("scAvatarStatus");
    const button = $("scAvatarUpload");

    if (!file) {
      status.textContent = "Choose a photo first.";
      return;
    }

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      status.textContent = "Use a JPG, PNG or WebP image.";
      return;
    }

    if (file.size > MAX_SIZE) {
      status.textContent = "Image must be 3 MB or smaller.";
      return;
    }

    button.disabled = true;
    status.textContent = "Uploading your picture...";

    try {
      const extension = file.type === "image/png" ? "png"
        : file.type === "image/webp" ? "webp" : "jpg";

      const path = `${currentUser.id}/${Date.now()}.${extension}`;

      const { error: uploadError } = await db.storage
        .from(BUCKET)
        .upload(path, file, {
          cacheControl: "3600",
          contentType: file.type,
          upsert: false
        });

      if (uploadError) throw uploadError;

      const { data: publicData } = db.storage
        .from(BUCKET)
        .getPublicUrl(path);

      const avatarUrl = publicData.publicUrl;

      const { error: updateError } = await db
        .from("sc_profiles")
        .update({ avatar_url: avatarUrl })
        .eq("user_id", currentUser.id);

      if (updateError) throw updateError;

      status.textContent = "Your display picture has been updated.";

      const updated = await loadOwnProfile();
      installProfileCard(updated);
      await loadPlayerProfiles();

    } catch (error) {
      console.error("Squad Command avatar error:", error);
      status.textContent = error.message || "Upload failed.";
    } finally {
      const uploadButton = $("scAvatarUpload");
      if (uploadButton) uploadButton.disabled = false;
    }
  }

  async function loadPlayerProfiles() {
    const { data, error } = await db
      .from("sc_profiles")
      .select("user_id,full_name,avatar_url");

    if (error) {
      console.warn("Could not load squad avatars:", error.message);
      return;
    }

    profileMap = new Map();

    (data || []).forEach(person => {
      const key = (person.full_name || "").trim().toLowerCase();
      if (key) profileMap.set(key, person);
    });

    decoratePlayerLists();
  }

  function decoratePlayerLists() {
    // Squad directory and player cards
    document.querySelectorAll("#dashboardContent .player-row")
      .forEach(row => {
        if (row.dataset.avatarEnhanced === "true") return;

        const heading = row.querySelector("h4");
        if (!heading) return;

        const name = heading.textContent.trim().toLowerCase();
        const person = profileMap.get(name);
        if (!person) return;

        const original = heading.parentElement;
        if (!original) return;

        const wrapper = document.createElement("div");
        wrapper.className = "sc-player-identity";

        const picture = document.createElement("span");
        picture.innerHTML = avatarMarkup(
          person.avatar_url,
          person.full_name,
          "sc-avatar-small"
        );

        original.parentElement.insertBefore(wrapper, original);
        wrapper.appendChild(picture);
        wrapper.appendChild(original);

        row.dataset.avatarEnhanced = "true";
      });

    // Full rankings table
    document.querySelectorAll("#dashboardContent tbody tr")
      .forEach(row => {
        if (row.dataset.avatarEnhanced === "true") return;

        const nameCell = row.children[1];
        if (!nameCell) return;

        const name = nameCell.textContent.trim().toLowerCase();
        const person = profileMap.get(name);
        if (!person) return;

        nameCell.innerHTML = `
          <span class="sc-player-identity">
            ${avatarMarkup(person.avatar_url, person.full_name,
"sc-avatar-small")}
            <span>${escapeHTML(person.full_name)}</span>
          </span>
        `;

        row.dataset.avatarEnhanced = "true";
      });
  }

  async function refresh() {
    if (refreshing || !currentUser || !$("dashboardScreen") ||
        $("dashboardScreen").classList.contains("hidden")) return;

    refreshing = true;

    try {
      const profile = await loadOwnProfile();
      installProfileCard(profile);
      await loadPlayerProfiles();
    } catch (error) {
      console.error("Squad Command profile error:", error);
    } finally {
      refreshing = false;
    }
  }

  function watchDashboard() {
    if (observer) observer.disconnect();

    const content = $("dashboardContent");
    if (!content) return;

    observer = new MutationObserver(() => {
      decoratePlayerLists();
    });

    observer.observe(content, {
      childList: true,
      subtree: true
    });
  }

  async function init() {
    addStyles();

    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY ||
        !window.supabase) {
      console.error("Avatar module: Supabase configuration unavailable.");
      return;
    }

    // Use the same stored Supabase session as the main application.
    db = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );

    const { data, error } = await db.auth.getSession();

    if (error) {
      console.error("Avatar session error:", error);
      return;
    }

    currentUser = data.session?.user || null;

    if (currentUser) {
      watchDashboard();
      await refresh();
    }

    db.auth.onAuthStateChange((event, session) => {
      currentUser = session?.user || null;

      if (event === "SIGNED_OUT" || !currentUser) {
        if (observer) observer.disconnect();
        $("scProfileCard")?.remove();
        profileMap.clear();
        return;
      }

      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        setTimeout(() => {
          watchDashboard();
          refresh();
        }, 150);
      }
    });

    // The main app renders its dashboard after this module may have loaded.
    const dashboardObserver = new MutationObserver(() => {
      if (currentUser && $("dashboardScreen") &&
          !$("dashboardScreen").classList.contains("hidden")) {
        watchDashboard();
        refresh();
      }
    });

    dashboardObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

/* Squad Command — live Supabase frontend. No schema changes; no local
database. */
(()=>{"use strict";
const COACH_EMAIL="edwinkezanabwo@gmail.com";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll
(s)];
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",
">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>new Date().toISOString().slice(0,10);
const initials=n=>String(n||"?").trim().split(/\s+/).map(x=>x[0]).slice(0,2
).join("").toUpperCase();
const fmtDate=d=>d?new Date(d+"T00:00:00").toLocaleDateString("en-GB",{day:
"2-digit",month:"short",year:"numeric"}):"";
const safeUrl=u=>/^https?:\/\//i.test(u||"")?u:"";

/* ---- config (existing config.js: property names are detected, not
assumed) ---- */
const g=n=>{try{return(0,eval)("typeof "+n+"!=='undefined'?"+n+":undefined"
)}catch{return undefined}};
const cfgObj=["SQUAD_CONFIG","APP_CONFIG","CONFIG","config",
"SUPABASE_CONFIG"].map(g).find(o=>o&&typeof o==="object")||{};
const pick=(...k)=>{for(const o of [window,cfgObj])for(const n of k)if(o&&
typeof o[n]==="string"&&o[n])return o[n];for(const n of k){const v=g(n);if(
typeof v==="string"&&v)return v}};
const SB_URL=pick("SUPABASE_URL","supabaseUrl","SUPABASE_PROJECT_URL","url")
||"https://rxgntqqtyyhusntlzkkg.supabase.co";
const SB_KEY=pick("SUPABASE_ANON_KEY","SUPABASE_PUBLISHABLE_KEY",
"SUPABASE_KEY","supabaseAnonKey","supabaseKey","anonKey","publishableKey",
"key");

const S={sb:null,user:null,m:null,coach:false,prof:null,mem:[],profs:{},
rank:[],att:[],sess:[],ann:[],errs:{},roster:[],pending:[],page:"overview",
dept:"All",pdept:"All",sel:null,slots:{},attDirty:false,mode:"in",ch:null,
ch2:null,route:0,fix:[],task:[],tac:null,prog:[],potw:null,rec:[],tacDirty:
false};

/* ---- UI helpers ---- */
let dT,tT;function toast(m,err){const t=$("#toast");t.textContent=
m;t.classList.toggle("err",!!err);t.classList.add("show");clearTimeout
(tT);tT=setTimeout(()=>t.classList.remove("show"),3200)}
function view(v){["auth","gate","app"].forEach(x=>$("#"+x).classList.toggle(
"hidden",x!==v))}
function gate(title,text,retry=true){view("gate");$("#gateTitle").innerHTML=
title;$("#gateText").textContent=text;$("#gateRetry").classList.toggle(
"hidden",!retry)}
async function busy(btn,fn){if(btn.disabled)return;const t=
btn.textContent;btn.disabled=true;btn.textContent="WORKING…";try{return
await fn()}finally{btn.disabled=false;btn.textContent=t}}
function openModal(title,html){$("#modalTitle").innerHTML=title;$(
"#modalBody").innerHTML=html;$("#modalBackdrop").classList.add("show")}
function closeModal(){$("#modalBackdrop").classList.remove("show")}
const loading=id=>{$(id).innerHTML='<div class="skeleton"></div>'};
function count(el,v,dec=0,suf=""){if(v==null||isNaN(v)){el.textContent="—";
return}const t0=performance.now();const f=t=>{const k=Math.min(1,(t-t0)/700
);el.innerHTML=(v*k).toFixed(dec)+(suf?`<span class="stat-unit">${suf}
</span>`:"");if(k<1)requestAnimationFrame(f)};requestAnimationFrame(f)}
const bar=(id,pct)=>{const e=$(id);if(e)e.style.width=Math.max(0,Math.min(
100,pct||0))+"%"};
const errBox=(k,msg)=>`<div class="empty-state error-state">${esc(msg)} (${
esc(S.errs[k]||"")}) <button class="text-link"
data-reload>RETRY</button></div>`;
document.addEventListener("error",e=>{if(e.target.tagName==="IMG")e.target.
remove()},true);

/* ---- data ---- */
const grp=p=>{const s=String(p||"").toLowerCase();return/keep|gk/.test(s)?
"G":/def|back/.test(s)?"D":/mid/.test(s)?"M":/forw|strik|wing|att/.test(s)?
"F":"?"};
async function loadAll(){
  const t=S.m.team_id,errs={};
  const q=async(k,p)=>{const r=await p;if(r.error){errs[k]=r.error.message;
return[]}return r.data||[]};
  const rpcq=async(k,fn)=>{const r=await S.sb.rpc(fn);if(r.error){errs[k]=
r.error.message;return null}return r.data};
  const [mem,rank,att,sess,ann,fix,task,tac,prog,potw,rec]=await Promise.all
([
    q("mem",S.sb.from("sc_memberships").select(
"id,user_id,team_id,role,status").eq("team_id",t)),
    q("rank",S.sb.from("sc_player_rankings").select("*").order(
"overall_score",{ascending:false})),
    q("att",S.sb.from("sc_attendance").select(
"player_id,training_date,status,note").eq("team_id",t)),
    q("sess",S.sb.from("sc_sessions").select("*").eq("team_id",t).order(
"session_date",{ascending:false})),
    q("ann",S.sb.from("sc_announcements").select("*").eq("team_id",t)),
    q("fix",S.sb.from("sc_fixtures").select("*").eq("team_id",t).order(
"match_date",{ascending:false})),
    q("task",S.sb.from("sc_tasks").select("*").eq("team_id",t).order(
"created_at",{ascending:false})),
    q("tac",S.sb.from("sc_tactics").select("*").eq("team_id",t)),
    rpcq("prog","sc_team_progress"),rpcq("potw","sc_player_of_week"),
    S.coach?q("rec",S.sb.from("sc_assessments").select("*").eq("team_id",t).
limit(60)):Promise.resolve([])]);
  const ids=[...new Set([...mem.map(m=>m.user_id),...rank.map(r=>
r.user_id)])];
  let profs=[];if(ids.length)profs=await q("prof",S.sb.from("sc_profiles").
select("user_id,full_name,department,position,avatar_url").in("user_id"
,ids));
  S.fix=fix;S.task=task;S.tac=tac[0]||null;S.prog=prog||[];S.potw=(potw&&
potw[0])||null;S.rec=rec;
  S.errs=errs;S.mem=mem;S.rank=rank;S.att=att;S.sess=sess;S.ann=ann;S.profs=
Object.fromEntries(profs.map(p=>[p.user_id,p]));
  const rm=Object.fromEntries(rank.map((r,i)=>[r.user_id,{...r,pos:i+1}]));
  const mk=m=>{const p=S.profs[m.user_id]||{};const r=rm[m.user_id];return{
mid:m.id,uid:m.user_id,name:p.full_name||"Unnamed player",dept:p.department
||"",pos:p.position||"",avatar:safeUrl(p.avatar_url),score:r?Number
(r.overall_score):null,rank:r?r.pos:null,rrow:r,status:m.status,att:attPct(
m.id)}};
  const isCoachRole=r=>/coach/i.test(r||"");
  S.roster=mem.filter(m=>m.status==="active"&&!isCoachRole(m.role)).map(mk).
sort((a,b)=>(b.score??-1)-(a.score??-1)||a.name.localeCompare(b.name));
  S.pending=mem.filter(m=>m.status==="pending").map(mk);
}
function attPct(mid,recs=S.att){const r=recs.filter(a=>String(a.player_id)
===String(mid)&&a.status!=="excused");if(!r.length)return null;return Math.
round(100*r.filter(a=>a.status==="present"||a.status==="late").length/r.
length)}

/* ---- rendering ---- */
const avatar=(p,c="rank-avatar")=>`<div class="${c}">${p.avatar?`<img src="
${esc(p.avatar)}" alt="" loading="lazy">`:esc(initials(p.name))}</div>`;
function card(p){return`<article class="player-card" data-player="${esc(p.
mid)}"><div class="player-photo"><span class="player-initials">${esc(
initials(p.name))}</span>${p.avatar?`<img src="${esc(p.avatar)}" alt="${esc(
p.name)}" loading="lazy">`:""}<span class="player-rating ${p.score==null?
"none":""}">${p.score==null?"N/A":Math.round(p.score)}</span></div><div
class="player-info"><div class="player-name">${esc(p.name)}</div><div
class="player-nickname">${p.rank?"Rank #"+p.rank:"Awaiting first assessment"
}</div><div class="player-meta"><span
class="dept-tag">${esc(p.dept||"—")}</span><span
class="position-tag">${esc(p.pos)}</span></div><div
class="player-progress"><i style="width:${p.score||0}
%"></i></div></div></article>`}
const none=(msg)=>`<div class="empty-state">${esc(msg)}</div>`;
function sectionOrErr(k,items,fn,empty){return S.errs[k]?errBox(k,"Could
not load this section."):items.length?items.map(fn).join(""):none(empty)}

const FORM={"4-3-3":{xy:[[50,90],[18,75],[39,78],[61,78],[82,75],[34,53],[50
,57],[66,53],[20,27],[50,18],[80,27]],g:"GDDDDMMMFFF"},"4-4-2":{xy:[[50,90
],[18,75],[39,78],[61,78],[82,75],[18,50],[39,53],[61,53],[82,50],[38,23],[
63,23]],g:"GDDDDMMMMFF"},"4-2-3-1":{xy:[[50,90],[18,75],[39,78],[61,78],[82,
75],[40,62],[60,62],[20,38],[50,40],[80,38],[50,18]],g:"GDDDDMMMMMF"},
"3-5-2":{xy:[[50,90],[28,77],[50,80],[72,77],[15,50],[35,55],[50,50],[65,55
],[85,50],[38,23],[62,23]],g:"GDDDMMMMMFF"}};
const LAB={G:"GK",D:"DF",M:"MF",F:"FW"};
const dot=(xy,txt,label,slot)=>{const b=slot!=null,tag=b?"button":"div";
return`<${tag} class="pitch-dot${b&&S.sel===slot?" selected":""}" ${b?
`data-slot="${slot}" `:""}style="left:${xy[0]}%;top:${xy[1]}%">${esc(txt)}
<span>${esc(label)}</span></${tag}>`};

function renderOverview(){
  const n=S.roster.length,pend=S.pending.length,rk=S.rank.map(r=>Number
(r.overall_score)).filter(x=>!isNaN(x));
  const recs=S.att.filter(a=>a.status!=="excused");const ap=recs.length?
Math.round(100*recs.filter(a=>a.status==="present"||a.status==="late").
length/recs.length):null;
  const avg=rk.length?rk.reduce((a,b)=>a+b,0)/rk.length:null;const done=S
.sess.filter(s=>s.session_date<today()).length;
  count($("#statPlayers"),S.errs.mem?null:n);count($("#statAttendance"),S
.errs.att?null:ap,0,"%");count($("#statRating"),S.errs.rank?null:avg,1);
count($("#statSessions"),S.errs.sess?null:done);
  bar("#playersBar",n+pend?100*n/(n+pend):0);bar("#attendanceBar",ap);bar(
"#ratingBar",avg);bar("#sessionsBar",S.sess.length?100*done/S.sess.length:0
);
  $("#navPlayerCount").textContent=String(n).padStart(2,"0");
  $("#overviewPlayers").innerHTML=sectionOrErr("mem",S.roster.slice(0,4
),card,"No approved players yet.");
  const top=S.rank.slice(0,4);
  $("#topRankings").innerHTML=S.errs.rank?errBox("rank","Rankings
unavailable."):top.length?top.map((r,i)=>{const p={name:r.full_name,avatar:
safeUrl((S.profs[r.user_id]||{}).avatar_url)};return`<div
class="rank-row"><span class="rank-num">0${i+1}</span>${avatar(p)}<div
class="rank-person"><b>${esc(r.full_name)}</b><small>${esc(r.department)} ·
${esc(r.position)}</small></div><span class="rank-score">${Math.round(r.
overall_score)}</span></div>`}).join(""):none("No published assessments
yet.");
  const lu=lineup("4-3-3");$("#miniPitch").innerHTML=FORM["4-3-3"].xy.map((
xy,i)=>lu[i]?dot(xy,initials(lu[i].name),lu[i].name.split(" ")[0]):"").join(
"");
  const nx=[...S.sess].filter(s=>s.session_date>=today()).sort((a,b)=>
a.session_date.localeCompare(b.session_date))[0];
  $("#nextSession").innerHTML=nx?`<div class="session-kicker"><span
class="live-dot"></span> NEXT TEAM SESSION</div><div
class="session-date"><b>${esc(fmtDate(nx.session_date).slice(0,2))}
</b><span>${esc(fmtDate(nx.session_date).slice(3))}</span></div><h3>${esc(nx
.title)}</h3><p>${esc(nx.description||"")}</p><div
class="session-meta"><span>◷
${esc((nx.session_time||"").slice(0,5))}</span><span>⌖
${esc(nx.venue||"")}</span></div><button class="btn btn-lime btn-wide"
data-goto="training">VIEW SESSIONS ↗</button>`:`<div
class="session-kicker"><span class="live-dot"></span> NEXT TEAM
SESSION</div>${none("No upcoming session scheduled.")}`;
}
function lineup(f){const used=new Set(),out=[];for(const g of FORM[f].g){
const p=S.roster.find(x=>!used.has(x.mid)&&grp(x.pos)===g);if(p)used.add
(p.mid);out.push(p||null)}return out}
function renderSquad(){const q=($("#playerSearch").value||"").toLowerCase();
const ps=S.roster.filter(p=>(S.dept==="All"||p.dept===S.dept)&&[p.name
,p.dept,p.pos].join(" ").toLowerCase().includes(q));$("#allPlayers"
).innerHTML=S.errs.mem?errBox("mem","Squad unavailable."):ps.length?ps.map
(card).join(""):none(S.roster.length?"No players match this search.":"No
approved players yet.")}
function renderTactics(){const f=$("#formationSelect").value,F=FORM[f];$(
"#tacticalPlayers").innerHTML=F.xy.map((xy,i)=>{const p=S.roster.find(x=>
x.mid===S.slots[i]);return dot(xy,p?initials(p.name):String(i+1),p?p.name.
split(" ")[0]:LAB[F.g[i]],i)}).join("");
  const p=S.roster.find(x=>x.mid===S.slots[S.sel]);$("#selectedSlot"
).textContent=S.sel==null?"SELECT A POSITION ON THE PITCH":`POSITION ${S.sel
+1} · ${p?p.name.toUpperCase():"UNASSIGNED"}`;
  $("#availablePlayers").innerHTML=S.roster.length?S.roster.map(p=>`<button
class="available-player" data-assign="${esc(p.mid)}">${avatar(p)}<span><b>${
esc(p.name)}</b><small>${esc(p.dept)} · ${esc(p.pos)}
</small></span></button>`).join(""):none("No approved players yet.")}
function renderTraining(){$("#sessionsList").innerHTML=sectionOrErr("sess",S
.sess,s=>{const up=s.session_date>=today();return`<div
class="session-row"><div class="session-icon">◎</div><div
class="session-details"><b>${esc(s.title)}</b><small>${esc(fmtDate(s.
session_date))} · ${esc((s.session_time||"").slice(0,5))} · ${esc(s.venue||
"")}</small>${s.description?`<small>${esc(s.description)}</small>`:""}</div><span
class="session-status">${up?"UPCOMING":"COMPLETED"}</span>${delBtn(
"sc_sessions",s.id)}</div>`},"No training sessions recorded yet.")}
function renderPerformance(){
  const q=($("#perfSearch").value||"").toLowerCase();const all=S.rank.map((r
,i)=>({...r,pos:i+1}));
  const rows=all.filter(r=>(S.pdept==="All"||r.department===S.pdept)&&String
(r.full_name).toLowerCase().includes(q));
  const sc=all.map(r=>Number(r.overall_score));const avg=sc.length?(sc.
reduce((a,b)=>a+b,0)/sc.length).toFixed(1):"—";const wait=S.roster.filter(p
=>p.rank==null).length;
  $("#performanceSummary").innerHTML=`<div
class="performance-kpi"><small>SQUAD AVERAGE</small><b>${avg}</b></div><div
class="performance-kpi"><small>RANKED
PLAYERS</small><b>${all.length}</b></div><div
class="performance-kpi"><small>AWAITING FIRST ASSESSMENT</small><b>${wait}
</b></div>`;
  $("#performanceRows").innerHTML=S.errs.rank?`<tr><td colspan="6">${errBox(
"rank","Rankings unavailable.")}</td></tr>`:rows.length?rows.map(r=>{const p
=S.roster.find(x=>x.uid===r.user_id)||{name:r.full_name,avatar:safeUrl((S
.profs[r.user_id]||{}).avatar_url),att:null};return`<tr class="clickable ${r
.pos<=3?"top3":""}" data-uid="${esc(r.user_id)}"><td>${String(r.pos).
padStart(2,"0")}</td><td><div class="table-player">${avatar(p)}<strong>${esc
(r.full_name)}</strong></div></td><td>${esc(r.department)}</td><td>${esc(r.
position)}</td><td>${p.att==null?"—":p.att+"%"}</td><td class="score-cell">
${Math.round(r.overall_score)}</td></tr>`}).join(""):`<tr><td colspan="6">${
none("No ranked players match.")}</td></tr>`}
function renderAnnouncements(){$("#announcementsList").innerHTML=
sectionOrErr("ann",[...S.ann].reverse(),a=>`<article
class="announcement-card"><small>${a.published===false?"DRAFT · ":""}TEAM
NOTICE</small><h3>${esc(a.title)}</h3><p>${esc(a.body)}</p>${delBtn(
"sc_announcements",a.id)}</article>`,"No announcements published yet.")}
function renderAttendance(){
  if(S.attDirty)return;const d=$("#attendanceDate").value||today();$(
"#attendanceDate").value=d;$("#attendanceDateLabel").textContent=fmtDate(d).
toUpperCase()+" REGISTER";
  if(S.errs.att){$("#attendanceRows").innerHTML=errBox("att","Attendance
unavailable.");return}
  if(S.coach){const rec=Object.fromEntries(S.att.filter(a=>a.training_date
===d).map(a=>[String(a.player_id),a]));
    $("#attendanceRows").innerHTML=S.roster.length?S.roster.map(p=>{const r=
rec[String(p.mid)]||{};return`<div class="attendance-row"><div
class="attendance-person">${avatar(p)}<span><b>${esc(p.name)}</b><small>${
esc(p.pos)}</small></span></div><span
class="dept-tag">${esc(p.dept)}</span><select
class="status-select" data-att="${esc(p.mid)}" aria-label="Status for ${esc(
p.name)}">${[["","Not marked"],["present","Present"],["late","Late"],[
"absent","Absent"],["excused","Excused"]].map(([v,l])=>`<option value="${v}"
${r.status===v?"selected":""}>${l}</option>`).join("")}</select><input
class="note-input" data-note="${esc(p.mid)}" placeholder="Note" value="${esc
(r.note||"")}" aria-label="Note for ${esc(p.name)}"></div>`}).join(""):none("No
approved players to register yet.")}
  else{const mine=S.att.filter(a=>String(a.player_id)===String(S.m.id)).sort
((a,b)=>b.training_date.localeCompare(a.training_date));$("#attendanceRows"
).innerHTML=mine.length?mine.map(a=>`<div class="attendance-row"><b>${esc(
fmtDate(a.training_date))}</b><span class="session-status">${esc(String(a.
status).toUpperCase())}</span><span>${esc(a.note||"")}</span></div>`).join(
""):none("No attendance recorded for you yet.")}}
function renderHQ(){if(!S.coach)return;const rec=S.att.filter(a=>
a.training_date===today()&&a.status!=="excused");const tp=rec.length?Math.
round(100*rec.filter(a=>a.status==="present"||a.status==="late").length/rec.
length):null;const sc=S.rank.map(r=>Number(r.overall_score));const avg=sc.
length?(sc.reduce((a,b)=>a+b,0)/sc.length).toFixed(1):"—";
  const c=(l,v)=>`<article class="stat-card"><div class="stat-top"><span>${l
}</span></div><div class="stat-value">${v}</div></article>`;
  $("#hqStats").innerHTML=c("ACTIVE PLAYERS",S.roster.length)+c("PENDING
APPROVALS",S.pending.length)+c("TODAY'S
ATTENDANCE",tp==null?"—":tp+"%")+c("SQUAD
AVERAGE",avg);
  $("#navPending").textContent=S.pending.length;
  $("#pendingList").innerHTML=S.errs.mem?errBox("mem","Registrations
unavailable."):S.pending.length?S.pending.map(p=>`<div class="session-row">
${avatar(p)}<div class="session-details"><b>${esc(p.name)}</b><small>${esc(p
.dept)} · ${esc(p.pos)}</small></div><div class="row-actions"><button
class="btn btn-lime" data-approve="${esc(p.mid)}">APPROVE</button><button
class="btn btn-red" data-reject="${esc(p.mid)}">REJECT</button></div></div>`
).join(""):none("No registrations waiting for approval.");
  const sel=$("#asPlayer"),cur=sel.value;sel.innerHTML=S.roster.map(p=>`<option
value="${esc(p.mid)}">${esc(p.name)}
(${esc(p.dept)})</option>`).join("")||'<option
value="">No approved players</option>';if(cur)sel.value=cur;
  if(!$("#asSliders").children.length)$("#asSliders").innerHTML=[[
"technical","Technical"],["fitness","Fitness"],["tactical","Tactical"],[
"consistency","Consistency"],["teamwork","Teamwork"]].map(([k,l])=>`<div
class="range-row"><label for="as-${k}">${l}</label><input type="range"
min="0" max="100" value="50" id="as-${k}"><output id="o-${k}
">50</output></div>`).join("")}
function renderAll(){applyTac();renderOverview();renderSquad();renderTactics
();renderTraining();renderPerformance();renderAnnouncements();
renderAttendance();renderHQ();renderExtra()}

/* ---- v2: team progress, Player of the Week, fixtures, tasks, saved
tactics ---- */
const isSetup=k=>/relation|function|schema cache|does not exist|42P01|42883|
PGRST20/i.test(S.errs[k]||"");
const need=w=>none(w+" is not set up yet. Run squad-command-additions.sql
once in Supabase, then refresh.");
const secErr=(k,w)=>S.errs[k]?(isSetup(k)?need(w):errBox(k,w+" unavailable."
)):"";
const delBtn=(tbl,id)=>S.coach&&id!=null?`<button class="btn btn-red"
data-del="${tbl}:${esc(id)}">DELETE</button>`:"";
function svgChart(d){const W=520,H=210,L=30,R=10,T=10,B=28,n=d.length,x=i=>n
===1?(L+W-R)/2:L+i*(W-L-R)/(n-1),y=v=>T+(H-T-B)*(1-v/100);
  const line=(k,c)=>{const pts=d.map((r,i)=>r[k]==null?null:[x(i),y(Number
(r[k]))]).filter(Boolean);return pts.length?`<polyline class="line-${c}"
points="${pts.map(p=>p.join(",")).join(" ")}"/>`+pts.map(p=>`<circle
class="pt-${c}" cx="${p[0]}" cy="${p[1]}" r="3.5"/>`).join(""):""};
  return`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img"
aria-label="Team progress by week">${[0,25,50,75,100].map(v=>`<line
class="chart-grid" x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}"/><text
class="chart-axis" x="2" y="${y(v)+3}">${v}</text>`).join("")}${d.map((r,i)
=>`<text class="chart-axis" x="${x(i)}" y="${H-8}" text-anchor="middle">${
esc(fmtDate(r.week_start).slice(0,6))}</text>`).join("")}${line("rating","a"
)}${line("attendance","b")}</svg><div class="chart-legend"><span><i
style="background:var(--lime)"></i>TEAM RATING (PUBLISHED
ASSESSMENTS)</span><span><i style="background:var(--gold)"></i>ATTENDANCE
%</span></div>`}
function fixRow(m){const pl=m.our_score!=null&&m.opp_score!=null,r=pl?
(m.our_score>m.opp_score?"WIN":m.our_score<m.opp_score?"LOSS":"DRAW")+" "+
m.our_score+" – "+m.opp_score:"UPCOMING";
  return`<div class="session-row"><div class="session-icon">⚑</div><div
class="session-details"><b>SC ${m.home_away==="away"?"@":"vs"} ${esc(m.
opponent)}</b><small>${esc(fmtDate(m.match_date))} · ${esc((m.match_time||""
).slice(0,5))} · ${esc(m.venue||"")}</small></div><span
class="session-status">${esc(r)}</span>${S.coach?`<div
class="row-actions"><button class="btn btn-muted" data-fedit="${esc(m.id)}
">EDIT</button>${delBtn("sc_fixtures",m.id)}</div>`:""}</div>`}
function taskRow(k){const pl=S.roster.find(x=>String(x.mid)===String
(k.player_id)),mine=String(k.player_id)===String(S.m.id);
  return`<div class="session-row ${k.done?"done":""}"><div
class="session-icon">▤</div><div class="session-details"><b>${esc(k.title)}
</b><small>${S.coach?esc(pl?pl.name:"Player")+" · ":""}${k.due_date?"Due "+
esc(fmtDate(k.due_date)):"No due date"}</small>${k.details?`<small>${esc(k.
details)}</small>`:""}</div><span class="session-status">${k.done?"DONE":
"OPEN"}</span><div class="row-actions">${mine||S.coach?`<button class="btn
btn-muted" data-done="${esc(k.id)}:${k.done?0:1}">${k.done?"REOPEN":"MARK
DONE"}</button>`:""}${delBtn("sc_tasks",k.id)}</div></div>`}
function applyTac(){if(S.tac&&!S.tacDirty){$("#formationSelect").value=S
.tac.formation;S.slots=S.tac.slots||{};$("#tacticalNote").value=S.tac.note||
""}}
function renderExtra(){
  const d=S.prog||[],L=d[d.length-1],P=d[d.length-2];let h=secErr("prog","Team
progress");
  if(!h)h=d.length?svgChart(d)+(L&&P&&L.rating!=null&&P.rating!=null?`<p
class="muted">Latest team rating ${Number(L.rating).toFixed(1)} (${Number(L.
rating)-Number(P.rating)>=0?"+":""}${(Number(L.rating)-Number(P.rating)).
toFixed(1)} vs previous week)</p>`:""):none("Not enough data yet. The graph
appears once assessments are published and attendance is recorded.");
  $$(".js-prog").forEach(e=>e.innerHTML='<div
class="panel-heading"><div><span class="eyebrow dark-eyebrow">THE SQUAD AS
ONE</span><h3>TEAM <em>PROGRESS</em></h3></div></div>'+h);
  const p=S.potw;let w=secErr("potw","Player of the Week");
  if(!w)w=p?`<div class="potw"><span class="eyebrow">WEEK OF ${esc(fmtDate(p
.week_start))}</span>${avatar({name:p.full_name,avatar:safeUrl(p.avatar_url)
})}<b>${esc(p.full_name)}</b><div class="player-meta"><span
class="dept-tag">${esc(p.department)}</span><span class="position-tag">${esc
(p.position)}</span></div><span
class="score-cell">${Math.round(p.score)}</span><small
class="muted">Chosen automatically from published assessments and
attendance.</small></div>`:none("Not enough data yet. A winner appears once
assessments are published.");
  $$(".js-potw").forEach(e=>e.innerHTML='<div
class="panel-heading"><div><span class="eyebrow dark-eyebrow">AUTOMATIC ·
EVERY WEEK</span><h3>PLAYER OF THE <em>WEEK</em></h3></div></div>'+w);
  const aw=S.roster.filter(x=>x.rank==null);
  $("#awaitList").innerHTML=aw.length?`<section class="panel"><div
class="panel-heading"><div><span class="eyebrow dark-eyebrow">NOT YET
RANKED</span><h3>AWAITING FIRST <em>ASSESSMENT</em></h3></div></div><div
class="session-list">${aw.map(x=>`<div class="session-row">${avatar(x)}<div
class="session-details"><b>${esc(x.name)}</b><small>${esc(x.dept)} · ${esc(x
.pos)}</small></div></div>`).join("")}</div></section>`:"";
  $("#fixturesList").innerHTML=S.errs.fix?secErr("fix","Fixtures"):S.fix.
length?S.fix.map(fixRow).join(""):none("No fixtures added yet.");
  $("#tasksList").innerHTML=S.errs.task?secErr("task","Tasks"):S.task.length
?S.task.map(taskRow).join(""):none(S.coach?"No tasks assigned yet.":"No
tasks assigned to you.");
  $("#availablePlayers").classList.toggle("hidden",!S.coach);$(
"#formationSelect").disabled=!S.coach;$("#tacticalNote").readOnly=!S.coach;
  if(!S.coach)$("#selectedSlot").textContent=S.tac?"LINEUP SET BY THE HEAD
COACH":"NO LINEUP SAVED YET";
  if(S.coach)$("#recentAssess").innerHTML=S.errs.rec?errBox("rec","Assessments
unavailable."):S.rec.length?[...S.rec].slice(-8).reverse().map(a=>{const q=S
.roster.find(x=>String(x.mid)===String(a.player_id));return`<div
class="session-row"><div class="session-details"><b>${esc(q?q.name:"Player")
}</b><small>T ${esc(a.technical)} · F ${esc(a.fitness)} · TAC ${esc(a.
tactical)} · C ${esc(a.consistency)} · TW ${esc(a.teamwork)}</small></div><span
class="session-status">${a.published?"PUBLISHED":"DRAFT"}</span></div>`}).
join(""):none("No assessments recorded yet.")}
function csv(name,rows){const q=v=>{v=String(v??"");if(/^[=+\-@]/.test(v))v=
"'"+v;return'"'+v.replace(/"/g,'""')+'"'};const b=new Blob([rows.map(r=>r.
map(q).join(",")).join("\n")],{type:"text/csv"}),a=document.createElement(
"a");a.href=URL.createObjectURL(b);a.download=name;a.click();setTimeout(()=>
URL.revokeObjectURL(a.href),1000)}
function fixModal(m){m=m||{};openModal(m.id?"EDIT <em>FIXTURE</em>":"ADD
<em>FIXTURE</em>",`<form id="fixForm" data-id="${esc(m.id||"")}"><div
class="form-grid"><div class="form-field full"><label for="fOpp">OPPONENT
*</label><input id="fOpp" required value="${esc(m.opponent||"")}"></div><div
class="form-field"><label for="fDate">DATE *</label><input id="fDate"
type="date" required value="${esc(m.match_date||today())}"></div><div
class="form-field"><label for="fTime">KICK-OFF</label><input id="fTime"
type="time" value="${esc((m.match_time||"").slice(0,5))}"></div><div
class="form-field"><label for="fVenue">VENUE</label><input id="fVenue"
value="${esc(m.venue||"")}"></div><div class="form-field"><label
for="fHA">HOME / AWAY</label><select id="fHA"><option value="home" ${m.
home_away!=="away"?"selected":""}>Home</option><option value="away" ${m.
home_away==="away"?"selected":""}>Away</option></select></div><div
class="form-field"><label for="fOur">OUR SCORE</label><input id="fOur"
type="number" min="0" value="${esc(m.our_score??"")}"></div><div
class="form-field"><label for="fOpp2">OPPONENT SCORE</label><input
id="fOpp2" type="number" min="0"
value="${esc(m.opp_score??"")}"></div></div><div
class="form-actions"><button type="button" class="btn btn-muted"
data-cancel>CANCEL</button><button class="btn btn-lime">SAVE
FIXTURE</button></div></form>`)}
function taskModal(){openModal("ASSIGN <em>TASK</em>",`<form
id="taskForm"><div class="form-field"><label for="tkPlayer">PLAYER
*</label><select id="tkPlayer">${S.roster.map(p=>`<option value="${esc(p.mid
)}">${esc(p.name)} (${esc(p.dept)})</option>`).join("")}</select></div><div
class="form-field"><label for="tkTitle">TASK *</label><input id="tkTitle"
required></div><div class="form-field"><label
for="tkDetails">DETAILS</label><textarea
id="tkDetails"></textarea></div><div class="form-field"><label
for="tkDue">DUE DATE</label><input id="tkDue" type="date"></div><div
class="form-actions"><button type="button" class="btn btn-muted"
data-cancel>CANCEL</button><button class="btn
btn-lime">ASSIGN</button></div></form>`)}
async function save(btn,table,row,id,okMsg){await busy(btn,async()=>{const r
=id?await S.sb.from(table).update(row).eq("id",id):await S.sb.from(table).
insert(row);if(r.error)return toast(r.error.message,true);closeModal();toast
(okMsg);await refresh()})}

/* ---- profile modal ---- */
function profile(p){const r=p.rrow||{};const dims=["technical","fitness",
"tactical","consistency","teamwork"].filter(k=>r[k]!=null);
  openModal(`PLAYER <em>PROFILE</em>`,`<div class="profile-top"><div
class="player-photo"><span class="player-initials">${esc(initials(p.name))}
</span>${p.avatar?`<img src="${esc(p.avatar)}" alt="">`:""}</div><div><div
class="player-name">${esc(p.name)}</div><div class="player-meta"><span
class="dept-tag">${esc(p.dept)}</span><span class="position-tag">${esc(p.pos
)}</span></div></div></div>
  <div class="bar-row"><span>OVERALL</span><i><b style="width:${p.score||0}
%"></b></i><span>${p.score==null?"—":Math.round(p.score)}</span></div>
  <div class="bar-row"><span>RANK</span><i></i><span>${p.rank?"#"+p.rank:"—"
}</span></div>
  <div class="bar-row"><span>ATTENDANCE</span><i><b style="width:${p.att||0}
%"></b></i><span>${p.att==null?"—":p.att+"%"}</span></div>
  ${dims.map(k=>`<div class="bar-row"><span>${k.toUpperCase()}</span><i><b
style="width:${Number(r[k])}%"></b></i><span>${Math.round(r[k])}
</span></div>`).join("")}
  ${p.score==null?'<p class="muted">Awaiting first published
assessment.</p>':""}`)}

/* ---- auth ---- */
function setMode(m){S.mode=m;$$("[data-auth]").forEach(b=>b.classList.toggle
("selected",b.dataset.auth===m));$("#regFields").hidden=m!=="up";$(
"#authSubmit").textContent=m==="in"?"SIGN IN":"CREATE ACCOUNT";$("#aPass"
).autocomplete=m==="in"?"current-password":"new-password";msg("")}
function msg(t,ok){const e=$("#authMsg");e.textContent=t;e.classList.toggle(
"ok",!!ok)}
async function submitAuth(e){e.preventDefault();const email=$("#aEmail"
).value.trim(),pass=$("#aPass").value;
  if(!/^\S+@\S+\.\S+$/.test(email))return msg("Enter a valid email address."
);if(pass.length<6)return msg("Password must be at least 6 characters.");
  const up=S.mode==="up",name=$("#aName").value.trim();if(up&&name.length<2)
return msg("Enter your full name.");
  const file=$("#aPhoto").files[0];if(up&&file&&!photoOk(file))return;
  await busy($("#authSubmit"),async()=>{msg("");try{
    if(!up){const{error}=await S.sb.auth.signInWithPassword({email,password:
pass});if(error)throw error;toast("Signed in.");return}
    const{data,error}=await S.sb.auth.signUp({email,password:pass,options:{
data:{full_name:name,nickname:$("#aNick").value.trim()||null,department:$(
"#aDept").value,position:$("#aPos").value}}});if(error)throw error;
    if(data.session){await ensureProfile(data.session.user);if(file)await
uploadAvatar(file,data.session.user.id,true);toast("Registration submitted.
Awaiting coach approval.")}
    else msg("Registration submitted. Confirm your email, then sign in. A
coach must approve you before you can enter.",true)
  }catch(err){msg(err.message||"Something went
wrong.");toast(err.message||"Authentication
failed.",true)}})}
async function ensureProfile(u){try{const{data}=await S.sb.from(
"sc_profiles").select("user_id").eq("user_id",u.id).maybeSingle();if(data)
return;const md=u.user_metadata||{};if(!md.full_name)return;await S.sb.from(
"sc_profiles").insert({user_id:u.id,full_name:md.full_name,department:
md.department,position:md.position})}catch{}}
const photoOk=f=>{if(!/^image\/(jpe?g|png|webp|gif)$/.test(f.type)){toast("Photo
must be JPG, PNG, WEBP or GIF.",true);return false}if(f.size>3*1048576){
toast("Photo must be under 3 MB.",true);return false}return true};
async function uploadAvatar(file,uid,quiet){if(!photoOk(file))return;const
path=`${uid}/${Date.now()}.${file.type.split("/")[1].replace("jpeg","jpg")}`
;
  const up=await S.sb.storage.from("player-avatars").upload(path,file,{
upsert:false,contentType:file.type});if(up.error)return toast
(up.error.message,true);
  const url=S.sb.storage.from("player-avatars").getPublicUrl
(path).data.publicUrl;const r=await S.sb.from("sc_profiles").update({
avatar_url:url}).eq("user_id",uid);
  if(r.error)return toast(r.error.message,true);if(!quiet){toast("Profile
photo updated.");await refresh()}}

/* ---- routing / session ---- */
async function route(session){const id=++S.route;unsubscribe();
  if(!session){S.user=null;S.m=null;S.coach=false;view("auth");return}
  S.user=session.user;gate("CHECKING <em>ACCOUNT…</em>","One moment.",false
);
  try{await ensureProfile(S.user);const{data,error}=await S.sb.from(
"sc_memberships").select("id,user_id,team_id,role,status").eq("user_id",S.
user.id);if(error)throw error;if(id!==S.route)return;
    const m=(data||[]).find(x=>x.status==="active")||(data||[])[0];
    if(!m)return gate("ACCOUNT <em>SETUP</em>","No team membership was
found for this account yet. If you just registered, wait a moment and check
again.");
    S.m=m;
    if(m.status==="pending")return gate("AWAITING <em>APPROVAL</em>","Your
registration was received. The head coach must approve you before you can
enter the squad dashboard.");
    if(m.status!=="active")return gate("ACCESS <em>NOT ACTIVE</em>","Your
membership is not active ("+m.status+"). Contact the head coach.",false);
    S.coach=(S.user.email||"").toLowerCase()===COACH_EMAIL&&m.role===
"head_coach";
    const{data:pf}=await S.sb.from("sc_profiles").select(
"full_name,avatar_url").eq("user_id",S.user.id).maybeSingle();S.prof=pf||{};
    $("#meName").textContent=S.prof.full_name||S.user.email;$("#meRole"
).textContent=S.coach?"Head Coach":"Player";
    $("#meAvatar").innerHTML=safeUrl(S.prof.avatar_url)?`<img src="${esc(S.
prof.avatar_url)}" alt="">`:esc(initials(S.prof.full_name||"SC"));
    $("#hqNav").classList.toggle("hidden",!S.coach);$$("[data-coach]").
forEach(b=>b.classList.toggle("hidden",!S.coach));
    view("app");S.page="overview";["#overviewPlayers","#allPlayers",
"#sessionsList","#announcementsList","#topRankings"].forEach(loading);
    await loadAll();if(id!==S.route)return;renderAll();goPage("overview");
subscribe();
  }catch(err){if(id===S.route)gate("CONNECTION <em>PROBLEM</em>",err.message
||"Could not reach the server.")}}
async function refresh(){if(!S.m||$("#app").classList.contains("hidden"))
return;await loadAll();renderAll()}

/* ---- realtime ---- */
let rT;const cb=()=>{clearTimeout(rT);rT=setTimeout(()=>refresh().catch(()=>
{}),500)};
function subscribe(){unsubscribe();const ch=S.sb.channel("sc-live-"+S.
user.id);["sc_memberships","sc_attendance","sc_assessments","sc_sessions",
"sc_announcements"].forEach(t=>ch.on("postgres_changes",{event:"*",schema:
"public",table:t},cb));ch.subscribe();S.ch=ch;
  if(!S.errs.fix&&!S.errs.task&&!S.errs.tac){const c2=S.sb.channel(
"sc-live2-"+S.user.id);["sc_fixtures","sc_tasks","sc_tactics"].forEach(t=>
c2.on("postgres_changes",{event:"*",schema:"public",table:t},cb));c2.
subscribe();S.ch2=c2}}
function unsubscribe(){clearTimeout(rT);[S.ch,S.ch2].forEach(c=>c&&S.sb.
removeChannel(c));S.ch=S.ch2=null}

/* ---- navigation ---- */
const LABEL={overview:"OVERVIEW",squad:"THE SQUAD",tactics:"TACTICS BOARD",
training:"TRAINING GROUND",performance:"PERFORMANCE",matches:"FIXTURES &
RESULTS",attendance:"ATTENDANCE",assignments:"PLAYER TASKS",announcements:
"ANNOUNCEMENTS",hq:"HEAD COACH HQ"};
function goPage(n){if(n==="hq"&&!S.coach)n="overview";S.page=n;$$(".page").
forEach(x=>x.classList.toggle("active",x.id==="page-"+n));$$(".nav-link").
forEach(x=>x.classList.toggle("active",x.dataset.page===n));$("#crumbName"
).textContent=LABEL[n]||n.toUpperCase();$("#sidebar").classList.remove(
"open");window.scrollTo(0,0)}

/* ---- coach actions ---- */
async function review(mid,approve){const vals=approve?["approved","approve",
"active"]:["rejected","reject","inactive"];let last;
  for(const v of vals){const{error}=await S.sb.rpc("sc_review_player",{
p_membership_id:mid,p_decision:v});if(!error)return;last=error;if(!/decision
|invalid|check|enum|unknown|not allowed/i.test(error.message||""))break}
throw last}
function sessionModal(){openModal("CREATE <em>SESSION</em>",`<form
id="sessForm"><div class="form-grid"><div class="form-field full"><label
for="sTitle">SESSION TITLE *</label><input id="sTitle" required></div><div
class="form-field"><label for="sDate">DATE *</label><input id="sDate"
type="date" required value="${today()}"></div><div
class="form-field"><label for="sTime">START TIME</label><input id="sTime"
type="time" value="16:00"></div><div class="form-field full"><label
for="sVenue">VENUE</label><input id="sVenue"></div><div class="form-field
full"><label for="sDesc">DESCRIPTION</label><textarea
id="sDesc"></textarea></div></div><div class="form-actions"><button
type="button" class="btn btn-muted" data-cancel>CANCEL</button><button
class="btn btn-lime">SAVE SESSION</button></div></form>`)}
function annModal(){openModal("PUBLISH <em>ANNOUNCEMENT</em>",`<form
id="annForm"><div class="form-field"><label for="nTitle">HEADLINE
*</label><input id="nTitle" required></div><div class="form-field"><label
for="nBody">MESSAGE *</label><textarea id="nBody"
required></textarea></div><div class="form-actions"><button type="button"
class="btn btn-muted" data-cancel>CANCEL</button><button class="btn
btn-lime">PUBLISH</button></div></form>`)}
async function guardedInsert(btn,table,row,okMsg){await busy(btn,async()=>{
const{error}=await S.sb.from(table).insert(row);if(error)return toast
(error.message,true);closeModal();toast(okMsg);await refresh()})}

/* ---- events ---- */
document.addEventListener("click",async e=>{const t=e.target,c=s=>t.closest
(s);let x;
  if(x=c("[data-page]")){e.preventDefault();goPage(x.dataset.page)}
  else if(x=c("[data-goto]"))goPage(x.dataset.goto);
  else if(c("#mobileMenu"))$("#sidebar").classList.toggle("open");
  else if(x=c("[data-auth]"))setMode(x.dataset.auth);
  else if(c("#togglePass")){const p=$("#aPass");p.type=p.type==="password"?
"text":"password";$("#togglePass").textContent=p.type==="password"?"SHOW":
"HIDE"}
  else if(c("#forgotBtn")){const em=$("#aEmail").value.trim();if(!em)return
msg("Enter your email first.");const{error}=await S.sb.auth.
resetPasswordForEmail(em,{redirectTo:location.href.split("#")[0]});error?msg
(error.message):msg("If that account exists, a reset link was sent.",true)}
  else if(c("[data-signout]")){await S.sb.auth.signOut();toast("Signed out."
)}
  else if(c("#gateRetry"))route((await S.sb.auth.getSession
()).data.session);
  else if(c("[data-reload]"))refresh();
  else if(c("#avatarBtn"))$("#avatarFile").click();
  else if(c("#modalClose")||c("[data-cancel]")||t.id==="modalBackdrop")
closeModal();
  else if(x=c("[data-filter]")){S.dept=x.dataset.filter;$$("[data-filter]").
forEach(b=>b.classList.toggle("selected",b===x));renderSquad()}
  else if(x=c("[data-pf]")){S.pdept=x.dataset.pf;$$("[data-pf]").forEach(b=>
b.classList.toggle("selected",b===x));renderPerformance()}
  else if(x=c("[data-player]")){const p=S.roster.find(p=>String(p.mid)===
x.dataset.player);if(p)profile(p)}
  else if(x=c("tr[data-uid]")){const p=S.roster.find(p=>p.uid===
x.dataset.uid);if(p)profile(p)}
  else if((x=c("[data-slot]"))&&S.coach){S.sel=Number(x.dataset.slot);
renderTactics()}
  else if((x=c("[data-assign]"))&&S.coach){S.tacDirty=true;if(S.sel==null)
return toast("Select a pitch position first.",true);for(const k in S.slots)
if(S.slots[k]===x.dataset.assign)delete S.slots[k];S.slots[S.sel]=
x.dataset.assign;renderTactics()}
  else if(c("#newSessionBtn")&&S.coach)sessionModal();
  else if(c("#newFixtureBtn")&&S.coach)fixModal();
  else if((x=c("[data-fedit]"))&&S.coach)fixModal(S.fix.find(m=>String(m.id)
===x.dataset.fedit));
  else if(c("#newTaskBtn")&&S.coach)taskModal();
  else if(x=c("[data-done]")){const[id,v]=x.dataset.done.split(":");await
busy(x,async()=>{const{error}=await S.sb.from("sc_tasks").update({done:v===
"1"}).eq("id",id);if(error)return toast(error.message,true);await refresh
()})}
  else if((x=c("[data-del]"))&&S.coach){if(!x.dataset.armed){x.dataset.armed
="1";x.textContent="CONFIRM?";setTimeout(()=>{x.dataset.armed=""
;x.textContent="DELETE"},3000);return}
    const[tbl,...r]=x.dataset.del.split(":");if(!["sc_sessions",
"sc_announcements","sc_fixtures","sc_tasks"].includes(tbl))return;const{
error}=await S.sb.from(tbl).delete().eq("id",r.join(":"));if(error)return
toast(error.message,true);toast("Deleted.");await refresh()}
  else if(c("#saveTactics")&&S.coach)await busy($("#saveTactics"),async()=>{
const{error}=await S.sb.from("sc_tactics").upsert({team_id:S.m.team_id,
formation:$("#formationSelect").value,slots:S.slots,note:$("#tacticalNote"
).value.trim()||null,updated_by:S.user.id},{onConflict:"team_id"});if(error)
return toast(error.message,true);S.tacDirty=false;toast("Tactics saved for
the squad.");await refresh()});
  else if(c("#allPresent")&&S.coach){$$("[data-att]").forEach(s=>{if(!
s.value)s.value="present"});S.attDirty=true;toast("Unmarked players set to
present. Save the register to confirm.")}
  else if(c("#exportRank"))csv("squad-leaderboard.csv",[["Rank","Player",
"Department","Position","Overall"],...S.rank.map((r,i)=>[i+1
,r.full_name,r.department,r.position,Math.round(r.overall_score)])]);
  else if(c("#exportAtt")&&S.coach)csv("attendance.csv",[["Date","Player",
"Department","Status","Note"],...S.att.map(a=>{const p=S.roster.find(z=>
String(z.mid)===String(a.player_id));return[a.training_date,p?p.name:
a.player_id,p?p.dept:"",a.status,a.note||""]})]);
  else if(c("#newAnnouncementBtn")&&S.coach)annModal();
  else if(c("#saveAttendance")&&S.coach)await busy($("#saveAttendance"),
async()=>{const d=$("#attendanceDate").value;if(!d)return toast("Choose a
training date.",true);
    const rows=$$("[data-att]").filter(s=>s.value).map(s=>({team_id:S
.m.team_id,player_id:s.dataset.att,training_date:d,status:s.value,note:($(
`[data-note="${CSS.escape(s.dataset.att)}"]`).value.trim())||null,
recorded_by:S.user.id}));
    if(!rows.length)return toast("Mark at least one player.",true);
    const{error}=await S.sb.from("sc_attendance").upsert(rows,{onConflict:
"team_id,player_id,training_date"});if(error)return toast(error.message,true
);S.attDirty=false;toast("Attendance saved.");await refresh()});
  else if((x=c("[data-approve]"))&&S.coach)await busy(x,async()=>{try{await
review(x.dataset.approve,true);toast("Player approved.");await refresh()}
catch(er){toast(er.message||"Approval failed.",true)}});
  else if((x=c("[data-reject]"))&&S.coach)await busy(x,async()=>{try{await
review(x.dataset.reject,false);toast("Player rejected.");await refresh()}
catch(er){toast(er.message||"Rejection failed.",true)}});
});
document.addEventListener("submit",async e=>{const f=e.target;if(f.id===
"authForm")return submitAuth(e);e.preventDefault();if(!S.coach)return;const
b=f.querySelector(".btn-lime");
  if(f.id==="sessForm")await guardedInsert(b,"sc_sessions",{team_id:S.m
.team_id,title:$("#sTitle").value.trim(),session_date:$("#sDate").value,
session_time:$("#sTime").value||null,venue:$("#sVenue").value.trim()||null,
description:$("#sDesc").value.trim()||null,created_by:S.user.id},"Training
session created.");
  if(f.id==="annForm")await guardedInsert(b,"sc_announcements",{team_id:S.m
.team_id,title:$("#nTitle").value.trim(),body:$("#nBody").value.trim(),
published:true,created_by:S.user.id},"Announcement published.");
  if(f.id==="fixForm"){const n=v=>v===""?null:Number(v),id=f.dataset.id||
null;const row={team_id:S.m.team_id,opponent:$("#fOpp").value.trim(),
match_date:$("#fDate").value,match_time:$("#fTime").value||null,venue:$(
"#fVenue").value.trim()||null,home_away:$("#fHA").value,our_score:n($(
"#fOur").value),opp_score:n($("#fOpp2").value),created_by:S.user.id};if(id){
delete row.team_id;delete row.created_by}await
save(b,"sc_fixtures",row,id,"Fixture
saved.")}
  if(f.id==="taskForm"){if(!$("#tkPlayer").value)return toast("Select a
player.",true);await save(b,"sc_tasks",{team_id:S.m.team_id,player_id:$(
"#tkPlayer").value,title:$("#tkTitle").value.trim(),details:$("#tkDetails"
).value.trim()||null,due_date:$("#tkDue").value||null,created_by:S.user.id},
null,"Task assigned.")}
  if(f.id==="assessForm"){const pid=$("#asPlayer").value;if(!pid)return
toast("Select a player.",true);const row={team_id:S.m.team_id,player_id:pid,
coach_notes:$("#asNotes").value.trim()||null,published:$("#asPub").checked,
assessed_by:S.user.id};["technical","fitness","tactical","consistency",
"teamwork"].forEach(k=>row[k]=Number($("#as-"+k).value));
    await busy($("#asSave"),async()=>{const{error}=await S.sb.from(
"sc_assessments").insert(row);if(error)return toast(error.message,true);
toast("Assessment saved.");$("#asNotes").value="";await refresh()})}});
document.addEventListener("input",e=>{const t=e.target;
  if(t.id==="playerSearch"||t.id==="perfSearch"){clearTimeout(dT);dT=
setTimeout(t.id==="playerSearch"?renderSquad:renderPerformance,150)}
  if(t.id==="tacticalNote")S.tacDirty=true;
  if(t.id&&t.id.startsWith("as-"))$("#o-"+t.id.slice(3)).textContent=t
.value;
  if(t.matches("[data-att],[data-note]"))S.attDirty=true});
document.addEventListener("change",e=>{const t=e.target;
  if(t.id==="formationSelect"){S.tacDirty=true;S.slots={};S.sel=null;
renderTactics()}
  if(t.id==="attendanceDate"){S.attDirty=false;renderAttendance()}
  if(t.id==="avatarFile"&&t.files[0]&&S.user){uploadAvatar(t.files[0],S.user
.id);t.value=""}});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeModal()});

/* ---- boot ---- */
function boot(){
  try{
    if(!window.supabase||!SB_KEY){gate("CONFIGURATION <em>MISSING</em>",!
window.supabase?"The Supabase client script did not load.":"config.js did
not expose a Supabase URL and anon key under a recognised name.",false);
return}
    let store=true;try{localStorage.setItem("_sc","1");localStorage.
removeItem("_sc")}catch{store=false}
    S.sb=window.supabase.createClient(SB_URL,SB_KEY,store?{}:{auth:{
persistSession:false,autoRefreshToken:true,detectSessionInUrl:false}});
    $("#attendanceDate").value=today();setMode("in");
    S.sb.auth.onAuthStateChange((ev,session)=>{if(ev==="TOKEN_REFRESHED"||ev
==="USER_UPDATED")return;if(ev==="SIGNED_IN"&&S.user&&session&&session.
user.id===S.user.id&&!$("#app").classList.contains("hidden"))return;
setTimeout(()=>route(session),0)});
    setTimeout(()=>{if(!$("#gate").classList.contains("hidden")&&/LOADING/.
test($("#gateTitle").textContent))gate("NO <em>RESPONSE</em>","The server
did not answer. Check your connection and the Supabase URL/key in
config.js.")},8000);
  }catch(err){gate("STARTUP <em>ERROR</em>",err&&err.message||"The app
could not start.",false)}
}
boot();
})();

window.addEventListener("unhandledrejection",e=>{console.error(e.reason)});
