/**
 * eFootball TZ — Full Platform
 *
 * KEYBOARD BUG FIX:
 *   AuthScreen is now defined OUTSIDE App() so React never remounts it on re-render.
 *   All sub-components (PayMethodPicker, ScoreEntry, etc.) are also top-level.
 *
 * SUPABASE BACKEND:
 *   Replace the SUPABASE_URL and SUPABASE_ANON_KEY below with your own project values.
 *   Run the SQL schema at the bottom of this file in your Supabase SQL editor.
 *   Then flip USE_SUPABASE = true.
 */

import { useState, useEffect, useRef, useCallback } from "react";

// ─── SUPABASE CONFIG ──────────────────────────────────────────────────────────
const USE_SUPABASE   = false;  // ← flip to true once you add your keys
const SUPABASE_URL   = "https://YOUR_PROJECT.supabase.co";
const SUPABASE_ANON  = "YOUR_ANON_KEY";

// Tiny Supabase REST helper (no SDK needed)
const sb = {
  async select(table, query = "") {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, "Content-Type": "application/json" },
    });
    return r.json();
  },
  async insert(table, body) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(body),
    });
    return r.json();
  },
  async update(table, match, body) {
    const query = Object.entries(match).map(([k,v]) => `${k}=eq.${v}`).join("&");
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
      method: "PATCH",
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(body),
    });
    return r.json();
  },
  // Supabase Realtime (chat / scores)
  channel(channelName, onMessage) {
    const ws = new WebSocket(`${SUPABASE_URL.replace("https","wss")}/realtime/v1/websocket?apikey=${SUPABASE_ANON}&vsn=1.0.0`);
    ws.onopen = () => ws.send(JSON.stringify({ topic: `realtime:${channelName}`, event: "phx_join", payload: {}, ref: "1" }));
    ws.onmessage = (e) => { try { const d = JSON.parse(e.data); if (d.event === "INSERT") onMessage(d.payload.record); } catch {} };
    return { close: () => ws.close() };
  },
};

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const APP_FEE_PCT  = 0.05;
const MIN_ENTRY    = 500;
const TEAM_SIZES   = [8, 16, 32];
const PAY_METHODS  = [
  { id:"mpesa",  name:"M-Pesa",       provider:"Vodacom", color:"#e10000", glow:"rgba(225,0,0,0.3)",    icon:"🔴", hint:"0744XXXXXXX" },
  { id:"tigo",   name:"Tigo Pesa",    provider:"Tigo",    color:"#00aaff", glow:"rgba(0,170,255,0.3)",  icon:"🔵", hint:"0671XXXXXXX" },
  { id:"airtel", name:"Airtel Money", provider:"Airtel",  color:"#ff6600", glow:"rgba(255,102,0,0.3)",  icon:"🟠", hint:"0688XXXXXXX" },
];

const fmt   = (n) => "TZS " + Number(n).toLocaleString();
const uid   = () => Math.random().toString(36).slice(2,8).toUpperCase();
const nowT  = () => new Date().toLocaleTimeString("en-US",{hour:"2-digit",minute:"2-digit"});
const todayD= () => new Date().toISOString().slice(0,10);

// ─── FIXTURE ENGINE ───────────────────────────────────────────────────────────
function generateFixtures(teams) {
  const groups = [];
  for (let i = 0; i < teams.length; i += 4) groups.push(teams.slice(i, i+4));
  const groupFixtures = [];
  groups.forEach((g, gi) => {
    for (let a = 0; a < g.length; a++)
      for (let b = a+1; b < g.length; b++)
        groupFixtures.push({ id:uid(), group:`Group ${String.fromCharCode(65+gi)}`,
          home:g[a].name, away:g[b].name, homeScore:null, awayScore:null, played:false });
  });
  const roundNames = ["Round of 32","Round of 16","Quarter-Finals","Semi-Finals","Final"];
  const knockoutRounds = [];
  let n = groups.length * 2;
  while (n >= 2) {
    const rname = roundNames[Math.max(0, roundNames.length - Math.log2(n) - 1)];
    knockoutRounds.push(Array.from({length:n/2}, () => ({
      id:uid(), round:rname, home:"TBD", away:"TBD",
      homeScore:null, awayScore:null, played:false, locked:true,
    })));
    n = n / 2;
  }
  return { groupFixtures, knockoutRounds };
}

function calcGroupStandings(teams, groupFixtures) {
  const groups = {};
  for (let i = 0; i < teams.length; i += 4) {
    const gname = `Group ${String.fromCharCode(65 + i/4)}`;
    groups[gname] = teams.slice(i, i+4).map(t => ({name:t.name,p:0,w:0,d:0,l:0,gf:0,ga:0,pts:0}));
  }
  groupFixtures.forEach(f => {
    if (!f.played) return;
    const home = Object.values(groups).flat().find(t => t.name===f.home);
    const away = Object.values(groups).flat().find(t => t.name===f.away);
    if (!home||!away) return;
    home.p++; away.p++;
    home.gf+=f.homeScore; home.ga+=f.awayScore;
    away.gf+=f.awayScore; away.ga+=f.homeScore;
    if (f.homeScore>f.awayScore){home.w++;home.pts+=3;away.l++;}
    else if (f.homeScore<f.awayScore){away.w++;away.pts+=3;home.l++;}
    else{home.d++;away.d++;home.pts++;away.pts++;}
  });
  Object.values(groups).forEach(g => g.sort((a,b)=>b.pts-a.pts||(b.gf-b.ga)-(a.gf-a.ga)));
  return groups;
}

// ─── SEED DATA ────────────────────────────────────────────────────────────────
const SEED_USERS = [
  {id:"U1",name:"Juma Ally",   email:"juma@tz.com",  phone:"0744111222",payMethod:"mpesa", verified:true,password:"pass123"},
  {id:"U2",name:"Hassan Mwita",email:"hassan@tz.com",phone:"0671333444",payMethod:"tigo",  verified:true,password:"pass123"},
  {id:"U3",name:"Baraka Kondo",email:"baraka@tz.com",phone:"0688555666",payMethod:"airtel",verified:true,password:"pass123"},
];

function makeSeedLeague() {
  const teams = [
    {name:"Kariakoo FC",managerId:"U1"},{name:"Kinondoni Boys",managerId:"U2"},
    {name:"Temeke United",managerId:"U3"},{name:"Yanga Stars",managerId:"U1"},
    {name:"Simba Youth",managerId:"U2"},{name:"Azam Juniors",managerId:"U3"},
    {name:"Coastal FC",managerId:"U1"},{name:"Kilimanjaro XI",managerId:"U2"},
  ];
  const {groupFixtures,knockoutRounds} = generateFixtures(teams);
  return {
    id:"DAR001",code:"DAR001",name:"Dar Street Cup",adminId:"U1",
    entryFee:5000,maxTeams:8,teams,escrow:40000,disbursed:false,
    status:"active",phase:"group",groupFixtures,knockoutRounds,
    chat:[
      {userId:"U2",userName:"Hassan Mwita",text:"Let's go Kinondoni! 🔥",time:"09:14 AM"},
      {userId:"U3",userName:"Baraka Kondo",text:"Temeke will win this 💪",time:"09:15 AM"},
    ],
    createdAt:todayD(),
  };
}

// ─── STYLES ───────────────────────────────────────────────────────────────────
const S = `
@import url('https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;900&family=Barlow:wght@300;400;500;600&display=swap');
*{box-sizing:border-box;margin:0;padding:0;}
body,#root{background:#060a0f;color:#dde6f0;font-family:'Barlow',sans-serif;min-height:100vh;}
.app{max-width:480px;margin:0 auto;min-height:100vh;background:#060a0f;position:relative;}
.grid-bg{position:fixed;top:0;left:50%;transform:translateX(-50%);width:480px;height:100vh;
  background-image:linear-gradient(rgba(0,255,140,0.025) 1px,transparent 1px),linear-gradient(90deg,rgba(0,255,140,0.025) 1px,transparent 1px);
  background-size:36px 36px;pointer-events:none;z-index:0;}
.z1{position:relative;z-index:1;}
/* AUTH */
.auth-wrap{min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:32px 24px;}
.auth-logo{font-family:'Orbitron',monospace;font-size:28px;font-weight:900;text-align:center;margin-bottom:4px;}
.auth-logo .e{color:#00ff8c;}.auth-logo .f{color:#fff;}.auth-logo .tz{color:#FFD700;font-size:16px;vertical-align:super;}
.auth-tagline{text-align:center;font-size:13px;color:rgba(255,255,255,0.35);letter-spacing:2px;margin-bottom:36px;}
.auth-card{background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:20px;padding:28px 22px;}
.auth-tabs{display:flex;margin-bottom:24px;border-bottom:1px solid rgba(255,255,255,0.08);}
.auth-tab{flex:1;padding:10px;text-align:center;font-weight:600;font-size:14px;color:rgba(255,255,255,0.35);cursor:pointer;border-bottom:2px solid transparent;transition:all 0.2s;}
.auth-tab.active{color:#00ff8c;border-bottom-color:#00ff8c;}
.verify-box{background:rgba(0,255,140,0.06);border:1px solid rgba(0,255,140,0.2);border-radius:12px;padding:16px;text-align:center;margin:16px 0;}
.verify-code{font-family:'Orbitron',monospace;font-size:28px;font-weight:900;color:#00ff8c;letter-spacing:8px;margin:8px 0;}
/* HEADER */
.hdr{padding:18px 20px 0;background:rgba(6,10,15,0.96);backdrop-filter:blur(16px);position:sticky;top:0;z-index:100;border-bottom:1px solid rgba(0,255,140,0.07);}
.hdr-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;}
.logo{font-family:'Orbitron',monospace;font-size:18px;font-weight:900;}
.logo .e{color:#00ff8c;}.logo .f{color:#fff;}.logo .tz{color:#FFD700;font-size:11px;vertical-align:super;}
.user-pill{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.09);border-radius:20px;padding:5px 12px;font-size:12px;cursor:pointer;}
.user-avatar{width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#00ff8c,#00c8ff);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#000;}
.nav{display:flex;overflow-x:auto;scrollbar-width:none;}
.nav::-webkit-scrollbar{display:none;}
.nb{flex-shrink:0;padding:9px 10px;border:none;background:transparent;color:rgba(255,255,255,0.35);font-family:'Barlow',sans-serif;font-size:11px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;cursor:pointer;border-bottom:2px solid transparent;transition:all 0.2s;white-space:nowrap;}
.nb.active{color:#00ff8c;border-bottom-color:#00ff8c;}
/* SECTIONS */
.sec{padding:20px;}
.sec-title{font-family:'Orbitron',monospace;font-size:10px;letter-spacing:4px;color:rgba(0,255,140,0.5);text-transform:uppercase;margin-bottom:16px;}
/* FIELDS */
.field{margin-bottom:14px;}
.field label{display:block;font-size:10px;letter-spacing:2px;color:rgba(0,255,140,0.55);text-transform:uppercase;margin-bottom:7px;}
.inp{width:100%;padding:12px 14px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:10px;color:#fff;font-family:'Barlow',sans-serif;font-size:15px;outline:none;transition:border 0.2s;-webkit-appearance:none;appearance:none;}
.inp:focus{border-color:rgba(0,255,140,0.4);}
.inp::placeholder{color:rgba(255,255,255,0.2);}
.inp option{background:#0a1018;}
.err{color:#ff4466;font-size:11px;margin-top:5px;}
/* BUTTONS */
.btn-g{width:100%;padding:14px;border-radius:12px;border:none;background:linear-gradient(135deg,#00ff8c,#00c8a0);color:#000;font-family:'Orbitron',monospace;font-size:12px;font-weight:900;letter-spacing:2px;cursor:pointer;transition:all 0.2s;box-shadow:0 4px 20px rgba(0,255,140,0.25);}
.btn-g:hover{transform:translateY(-1px);}
.btn-g:disabled{opacity:0.35;cursor:not-allowed;transform:none;}
.btn-ghost{width:100%;padding:12px;margin-top:10px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);background:transparent;color:rgba(255,255,255,0.4);font-family:'Barlow',sans-serif;font-size:14px;cursor:pointer;}
.btn-outline{padding:8px 14px;border-radius:8px;border:1px solid rgba(0,255,140,0.4);background:transparent;color:#00ff8c;font-family:'Orbitron',monospace;font-size:10px;letter-spacing:1px;cursor:pointer;}
/* CARDS */
.card{border-radius:14px;padding:16px;margin-bottom:14px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.07);position:relative;overflow:hidden;}
.card-stripe{position:absolute;top:0;left:0;right:0;height:2px;background:linear-gradient(90deg,#00ff8c,#00c8ff);}
.card-name{font-family:'Orbitron',monospace;font-size:14px;font-weight:700;color:#fff;margin-bottom:3px;}
.card-sub{font-size:12px;color:rgba(255,255,255,0.35);}
.cstats{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin:12px 0;}
.cstat{background:rgba(0,0,0,0.25);border-radius:8px;padding:9px 8px;}
.cstat-l{font-size:9px;letter-spacing:1.5px;color:rgba(255,255,255,0.3);text-transform:uppercase;margin-bottom:3px;}
.cstat-v{font-family:'Orbitron',monospace;font-size:13px;font-weight:700;}
/* PROGRESS */
.prog-bg{height:4px;background:rgba(255,255,255,0.07);border-radius:2px;overflow:hidden;margin-top:6px;}
.prog-fill{height:100%;border-radius:2px;background:linear-gradient(90deg,#00ff8c,#00c8ff);}
/* ESCROW */
.escrow{border-radius:10px;padding:12px 14px;background:rgba(0,255,140,0.05);border:1px solid rgba(0,255,140,0.15);margin:10px 0;display:flex;align-items:center;gap:10px;}
.escrow-amt{font-family:'Orbitron',monospace;font-size:16px;font-weight:700;color:#00ff8c;}
/* PHASE BADGE */
.pbadge{display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:20px;font-size:10px;font-family:'Orbitron',monospace;letter-spacing:1px;}
.pg{background:rgba(0,200,255,0.1);border:1px solid rgba(0,200,255,0.3);color:#00c8ff;}
.pk{background:rgba(255,200,0,0.1);border:1px solid rgba(255,200,0,0.3);color:#FFD700;}
.pd{background:rgba(0,255,140,0.1);border:1px solid rgba(0,255,140,0.3);color:#00ff8c;}
/* MODAL */
.overlay{position:fixed;inset:0;background:rgba(0,0,0,0.88);backdrop-filter:blur(10px);z-index:200;display:flex;align-items:flex-end;justify-content:center;}
.modal{width:100%;max-width:480px;background:#0a1018;border-radius:24px 24px 0 0;border-top:1px solid rgba(0,255,140,0.15);padding:24px 20px 44px;animation:up .3s cubic-bezier(.34,1.4,.64,1);max-height:93vh;overflow-y:auto;}
@keyframes up{from{transform:translateY(100%);opacity:0}to{transform:translateY(0);opacity:1}}
.m-handle{width:36px;height:4px;background:rgba(255,255,255,0.1);border-radius:2px;margin:0 auto 20px;}
.m-title{font-family:'Orbitron',monospace;font-size:16px;font-weight:700;margin-bottom:5px;}
.m-sub{font-size:13px;color:rgba(255,255,255,0.4);margin-bottom:20px;line-height:1.5;}
/* PAYMENT PICKER */
.pay-opts{display:flex;gap:8px;margin-bottom:14px;}
.pay-opt{flex:1;padding:10px 5px;border-radius:10px;border:1px solid rgba(255,255,255,0.09);background:rgba(255,255,255,0.03);text-align:center;cursor:pointer;transition:all 0.2s;}
.pay-opt.sel{border-color:var(--pc);box-shadow:0 0 12px var(--pg);}
.pay-opt-icon{font-size:17px;}
.pay-opt-name{font-family:'Orbitron',monospace;font-size:9px;color:var(--pc);margin-top:3px;}
/* SUMMARY */
.sum{border-radius:12px;padding:14px;background:rgba(0,255,140,0.04);border:1px solid rgba(0,255,140,0.12);margin-bottom:16px;}
.sum-row{display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid rgba(255,255,255,0.05);}
.sum-row:last-child{border-bottom:none;}
.sum-label{font-size:12px;color:rgba(255,255,255,0.4);}
.sum-val{font-family:'Orbitron',monospace;font-size:12px;font-weight:700;}
/* PROCESSING / SUCCESS */
.proc{text-align:center;padding:36px 0;}
.spin{width:50px;height:50px;border:3px solid rgba(255,255,255,0.07);border-radius:50%;animation:spin .75s linear infinite;margin:0 auto 16px;}
@keyframes spin{to{transform:rotate(360deg)}}
.proc-t{font-family:'Orbitron',monospace;font-size:13px;letter-spacing:2px;margin-bottom:5px;}
.proc-s{font-size:12px;color:rgba(255,255,255,0.35);line-height:1.6;}
.suc{text-align:center;padding:24px 0;}
.suc-icon{font-size:60px;animation:pop .35s cubic-bezier(.34,1.7,.64,1);}
@keyframes pop{from{transform:scale(0)}to{transform:scale(1)}}
.suc-title{font-family:'Orbitron',monospace;font-size:20px;font-weight:900;color:#00ff8c;margin:14px 0 8px;}
.suc-sub{font-size:13px;color:rgba(255,255,255,0.4);line-height:1.7;}
.suc-code{display:inline-block;margin-top:14px;padding:8px 20px;border-radius:20px;background:rgba(0,255,140,0.1);border:1px solid rgba(0,255,140,0.3);font-family:'Orbitron',monospace;font-size:16px;color:#00ff8c;letter-spacing:4px;}
/* FIXTURES */
.phase-title{font-family:'Orbitron',monospace;font-size:10px;letter-spacing:3px;color:rgba(255,200,0,0.6);text-transform:uppercase;margin:16px 0 8px;}
.fx{border-radius:10px;padding:11px 13px;margin-bottom:8px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;gap:8px;}
.fx-team{flex:1;font-size:13px;font-weight:600;}
.fx-team.r{text-align:right;}
.fx-score{font-family:'Orbitron',monospace;font-size:14px;font-weight:700;color:#FFD700;padding:4px 10px;border-radius:6px;background:rgba(255,215,0,0.08);min-width:58px;text-align:center;}
.fx-vs{font-size:11px;color:rgba(255,255,255,0.2);min-width:22px;text-align:center;}
.s-inp{width:32px;padding:5px 4px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.15);border-radius:6px;color:#fff;font-family:'Orbitron',monospace;font-size:13px;text-align:center;outline:none;}
.s-confirm{padding:5px 8px;background:rgba(0,255,140,0.15);border:1px solid rgba(0,255,140,0.3);border-radius:6px;color:#00ff8c;font-size:11px;cursor:pointer;}
/* STANDINGS TABLE */
.t-hdr{display:grid;grid-template-columns:22px 1fr 26px 26px 26px 26px 40px;padding:7px 12px;font-size:9px;letter-spacing:1.5px;color:rgba(255,255,255,0.22);text-transform:uppercase;background:rgba(0,0,0,0.3);}
.t-row{display:grid;grid-template-columns:22px 1fr 26px 26px 26px 26px 40px;align-items:center;padding:9px 12px;border-bottom:1px solid rgba(255,255,255,0.03);font-size:12px;}
.t-rank{font-family:'Orbitron',monospace;font-size:10px;color:rgba(255,255,255,0.3);}
.t-rank.g1{color:#FFD700;}.t-rank.g2{color:#c0c0c0;}.t-rank.q{color:#00c8ff;}
.t-pts{font-family:'Orbitron',monospace;font-weight:700;color:#00ff8c;text-align:right;font-size:12px;}
.t-num{color:rgba(255,255,255,0.4);text-align:center;font-size:11px;}
.qualify-note{font-size:10px;color:rgba(0,200,255,0.5);padding:6px 12px;background:rgba(0,200,255,0.04);border-top:1px solid rgba(0,200,255,0.08);}
/* CHAT */
.chat-root{display:flex;flex-direction:column;height:calc(100vh - 108px);}
.chat-sel{padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.06);}
.chat-body{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px;}
.chat-body::-webkit-scrollbar{width:3px;}
.chat-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.1);border-radius:2px;}
.msg{max-width:80%;}
.msg.mine{align-self:flex-end;}.msg.theirs{align-self:flex-start;}
.msg-name{font-size:10px;color:rgba(255,255,255,0.3);margin-bottom:3px;}
.msg.mine .msg-name{text-align:right;}
.msg-bubble{padding:9px 13px;border-radius:14px;font-size:14px;line-height:1.4;}
.msg.mine .msg-bubble{background:rgba(0,255,140,0.15);border:1px solid rgba(0,255,140,0.2);border-bottom-right-radius:4px;}
.msg.theirs .msg-bubble{background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);border-bottom-left-radius:4px;}
.msg-time{font-size:9px;color:rgba(255,255,255,0.2);margin-top:3px;}
.msg.mine .msg-time{text-align:right;}
.chat-footer{padding:10px 14px;border-top:1px solid rgba(255,255,255,0.07);display:flex;gap:8px;background:rgba(6,10,15,0.97);}
.chat-inp{flex:1;padding:11px 14px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:12px;color:#fff;font-family:'Barlow',sans-serif;font-size:14px;outline:none;}
.chat-inp:focus{border-color:rgba(0,255,140,0.3);}
.chat-send{padding:11px 16px;border-radius:12px;border:none;background:linear-gradient(135deg,#00ff8c,#00c8a0);color:#000;font-family:'Orbitron',monospace;font-size:11px;font-weight:700;cursor:pointer;}
/* JOIN BY CODE */
.code-box{border-radius:14px;padding:20px;background:rgba(255,200,0,0.05);border:1px solid rgba(255,200,0,0.15);margin-bottom:20px;text-align:center;}
.code-inp{background:rgba(0,0,0,0.4);border:1px solid rgba(255,200,0,0.3);border-radius:10px;padding:14px;color:#FFD700;font-family:'Orbitron',monospace;font-size:22px;letter-spacing:6px;text-align:center;width:100%;outline:none;}
.code-inp::placeholder{color:rgba(255,200,0,0.2);font-size:16px;letter-spacing:3px;}
/* SIZE OPTS */
.size-opts{display:flex;gap:8px;margin-bottom:14px;}
.size-opt{flex:1;padding:12px 6px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);text-align:center;cursor:pointer;transition:all 0.2s;}
.size-opt.sel{border-color:#00ff8c;background:rgba(0,255,140,0.08);}
.size-opt-n{font-family:'Orbitron',monospace;font-size:20px;font-weight:700;}
.size-opt-l{font-size:10px;color:rgba(255,255,255,0.3);margin-top:2px;}
/* INNER TABS */
.itabs{display:flex;gap:6px;margin-bottom:16px;}
.itab{flex:1;padding:8px;border-radius:8px;text-align:center;border:1px solid rgba(255,255,255,0.08);background:transparent;color:rgba(255,255,255,0.35);font-family:'Barlow',sans-serif;font-size:12px;font-weight:600;cursor:pointer;transition:all 0.2s;}
.itab.active{background:rgba(0,255,140,0.08);border-color:rgba(0,255,140,0.35);color:#00ff8c;}
/* INFO PILL */
.info-pill{display:flex;align-items:flex-start;gap:8px;padding:10px 13px;border-radius:10px;background:rgba(0,200,255,0.05);border:1px solid rgba(0,200,255,0.1);font-size:12px;color:rgba(255,255,255,0.35);margin-bottom:16px;line-height:1.6;}
/* PRIZE CARD */
.prize-card{border-radius:12px;padding:16px;background:linear-gradient(135deg,rgba(255,215,0,0.08),rgba(255,140,0,0.04));border:1px solid rgba(255,215,0,0.2);margin-bottom:10px;text-align:center;}
.prize-amt{font-family:'Orbitron',monospace;font-size:20px;font-weight:900;color:#FFD700;}
/* V BADGE */
.vbadge{display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border-radius:10px;font-size:10px;background:rgba(0,255,140,0.1);border:1px solid rgba(0,255,140,0.25);color:#00ff8c;font-family:'Orbitron',monospace;}
/* SUPABASE STATUS */
.sb-status{display:flex;align-items:center;gap:6px;padding:8px 14px;border-radius:8px;font-size:11px;margin-bottom:16px;}
.sb-live{background:rgba(0,255,140,0.08);border:1px solid rgba(0,255,140,0.2);color:#00ff8c;}
.sb-demo{background:rgba(255,200,0,0.08);border:1px solid rgba(255,200,0,0.2);color:#FFD700;}
`;

// ─── SUB-COMPONENTS (all outside App — no keyboard bug!) ──────────────────────

// Payment method picker
function PayMethodPicker({ selected, onChange }) {
  return (
    <div className="pay-opts">
      {PAY_METHODS.map(pm => (
        <div key={pm.id} className={`pay-opt${selected.id===pm.id?" sel":""}`}
          style={{"--pc":pm.color,"--pg":pm.glow}} onClick={() => onChange(pm)}>
          <div className="pay-opt-icon">{pm.icon}</div>
          <div className="pay-opt-name">{pm.name}</div>
        </div>
      ))}
    </div>
  );
}

// Processing spinner
function Processing({ color, label, sub }) {
  return (
    <div className="proc">
      <div className="spin" style={{borderTopColor:color||"#00ff8c"}} />
      <div className="proc-t" style={{color:color||"#00ff8c"}}>{label||"PROCESSING"}</div>
      <div className="proc-s">{sub}</div>
    </div>
  );
}

// Prize summary rows
function SumRow({ label, value, color }) {
  return (
    <div className="sum-row">
      <span className="sum-label">{label}</span>
      <span className="sum-val" style={{color:color||"#fff"}}>{value}</span>
    </div>
  );
}

// League card on browse screen
function LeagueCard({ league, users, onJoin, netPrize }) {
  const admin = users.find(u => u.id === league.adminId);
  const pct   = (league.teams.length / league.maxTeams) * 100;
  return (
    <div className="card">
      <div className="card-stripe" />
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
        <div>
          <div className="card-name">{league.name}</div>
          <div className="card-sub">#{league.code} · by {admin?.name}</div>
        </div>
        <span className="pbadge pg">OPEN</span>
      </div>
      <div className="cstats">
        <div className="cstat"><div className="cstat-l">Entry</div><div className="cstat-v">{fmt(league.entryFee)}</div></div>
        <div className="cstat"><div className="cstat-l">Prize</div><div className="cstat-v" style={{color:"#FFD700"}}>{fmt(netPrize)}</div></div>
        <div className="cstat"><div className="cstat-l">Slots</div><div className="cstat-v" style={{color:"#00ff8c"}}>{league.teams.length}/{league.maxTeams}</div></div>
      </div>
      <div className="escrow">
        <span style={{fontSize:22}}>🔐</span>
        <div>
          <div style={{fontSize:11,color:"rgba(255,255,255,0.4)"}}>Held in Escrow — Admin Cannot Access</div>
          <div className="escrow-amt">{fmt(league.escrow)}</div>
          <div style={{fontSize:10,color:"rgba(255,255,255,0.25)",marginTop:2}}>Auto-paid to winners when league ends</div>
        </div>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"rgba(255,255,255,0.3)",margin:"8px 0 5px"}}>
        <span>Slots filled</span><span>{league.teams.length}/{league.maxTeams}</span>
      </div>
      <div className="prog-bg"><div className="prog-fill" style={{width:pct+"%"}} /></div>
      <button className="btn-g" style={{marginTop:14}} onClick={() => onJoin(league)}>REGISTER YOUR TEAM</button>
    </div>
  );
}

// Fixture row with optional score entry
function FxRow({ fx, isAdmin, lgId, onScoreSubmit }) {
  const [h, setH] = useState("");
  const [a, setA] = useState("");
  return (
    <div className="fx" style={fx.locked?{opacity:0.4}:{}}>
      <div className="fx-team">{fx.home}</div>
      {fx.locked
        ? <div style={{fontSize:10,color:"rgba(255,255,255,0.2)",letterSpacing:2,padding:"4px 8px",border:"1px solid rgba(255,255,255,0.08)",borderRadius:6}}>LOCKED</div>
        : fx.played
          ? <div className="fx-score">{fx.homeScore} – {fx.awayScore}</div>
          : isAdmin
            ? <div style={{display:"flex",gap:4,alignItems:"center"}}>
                <input className="s-inp" value={h} onChange={e=>setH(e.target.value)} maxLength={2} />
                <span style={{color:"rgba(255,255,255,0.3)",fontSize:12}}>–</span>
                <input className="s-inp" value={a} onChange={e=>setA(e.target.value)} maxLength={2} />
                <button className="s-confirm" onClick={() => { onScoreSubmit(lgId, fx.id, Number(h), Number(a)); setH(""); setA(""); }}>✓</button>
              </div>
            : <div className="fx-vs">VS</div>}
      <div className="fx-team r">{fx.away}</div>
    </div>
  );
}

// ─── AUTH SCREEN — top level, never remounted ─────────────────────────────────
function AuthScreen({ users, setUsers, setCurrentUser }) {
  const [mode,       setMode]       = useState("login");
  const [form,       setForm]       = useState({name:"",email:"",phone:"",password:"",payMethod:"mpesa"});
  const [verifying,  setVerifying]  = useState(false);
  const [verifyIn,   setVerifyIn]   = useState("");
  const [err,        setErr]        = useState("");
  const DEMO_CODE = "847261";

  const update = useCallback((key, val) => setForm(p => ({...p, [key]:val})), []);

  async function doLogin() {
    setErr("");
    if (USE_SUPABASE) {
      // Supabase auth sign in
      const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method:"POST",
        headers:{"apikey":SUPABASE_ANON,"Content-Type":"application/json"},
        body:JSON.stringify({email:form.email,password:form.password}),
      });
      const d = await r.json();
      if (d.error) { setErr(d.error_description||"Invalid credentials"); return; }
      const profile = await sb.select("profiles",`?id=eq.${d.user.id}`);
      setCurrentUser({...profile[0], token: d.access_token});
    } else {
      const u = users.find(u => u.email===form.email && u.password===form.password);
      if (!u) { setErr("Invalid email or password."); return; }
      setCurrentUser(u);
    }
  }

  async function doRegister() {
    setErr("");
    if (!form.name||!form.email||!form.phone||!form.password) { setErr("All fields are required."); return; }
    if (users.find(u=>u.email===form.email)) { setErr("Email already registered."); return; }
    if (USE_SUPABASE) {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
        method:"POST",
        headers:{"apikey":SUPABASE_ANON,"Content-Type":"application/json"},
        body:JSON.stringify({email:form.email,password:form.password,data:{name:form.name,phone:form.phone,pay_method:form.payMethod}}),
      });
      const d = await r.json();
      if (d.error) { setErr(d.error_description||"Registration failed"); return; }
      setVerifying(true); // Supabase sends real email
    } else {
      setVerifying(true); // demo: show code on screen
    }
  }

  function confirmVerify() {
    setErr("");
    if (verifyIn !== DEMO_CODE) { setErr(`Wrong code — demo code is: ${DEMO_CODE}`); return; }
    const u = {id:uid(),name:form.name,email:form.email,phone:form.phone,payMethod:form.payMethod,verified:true,password:form.password};
    setUsers(p=>[...p,u]);
    setCurrentUser(u);
  }

  return (
    <div className="app">
      <style>{S}</style>
      <div className="grid-bg" />
      <div className="z1 auth-wrap">
        <div className="auth-logo"><span className="e">e</span><span className="f">Football</span><span className="tz"> TZ</span></div>
        <div className="auth-tagline">TANZANIA LEAGUE PLATFORM</div>
        {!verifying ? (
          <div className="auth-card">
            <div className="auth-tabs">
              {[["login","SIGN IN"],["register","REGISTER"]].map(([id,lbl]) => (
                <div key={id} className={`auth-tab${mode===id?" active":""}`} onClick={() => {setMode(id);setErr("");}}>
                  {lbl}
                </div>
              ))}
            </div>
            {mode==="register" && (
              <div className="field">
                <label>Full Name</label>
                <input className="inp" placeholder="Your full name" value={form.name} onChange={e=>update("name",e.target.value)} />
              </div>
            )}
            <div className="field">
              <label>Email</label>
              <input className="inp" type="email" placeholder="your@email.com" value={form.email} onChange={e=>update("email",e.target.value)} />
            </div>
            {mode==="register" && (
              <>
                <div className="field">
                  <label>Phone Number (for prize payouts)</label>
                  <input className="inp" type="tel" placeholder="0744XXXXXXX" value={form.phone} onChange={e=>update("phone",e.target.value)} />
                </div>
                <div className="field">
                  <label>Default Payment Method</label>
                  <PayMethodPicker selected={PAY_METHODS.find(p=>p.id===form.payMethod)||PAY_METHODS[0]} onChange={pm=>update("payMethod",pm.id)} />
                </div>
              </>
            )}
            <div className="field">
              <label>Password</label>
              <input className="inp" type="password" placeholder="••••••••" value={form.password} onChange={e=>update("password",e.target.value)} />
            </div>
            {err && <div className="err" style={{marginBottom:12}}>{err}</div>}
            <button className="btn-g" onClick={mode==="login"?doLogin:doRegister}>
              {mode==="login"?"SIGN IN":"CREATE ACCOUNT"}
            </button>
          </div>
        ) : (
          <div className="auth-card">
            <div style={{textAlign:"center",fontSize:18,fontFamily:"Orbitron,monospace",marginBottom:8}}>📧 Verify Email</div>
            <p style={{fontSize:13,color:"rgba(255,255,255,0.4)",textAlign:"center",marginBottom:16,lineHeight:1.6}}>
              A code was sent to<br /><strong style={{color:"#fff"}}>{form.email}</strong>
            </p>
            {!USE_SUPABASE && (
              <div className="verify-box">
                <div style={{fontSize:11,color:"rgba(0,255,140,0.5)",letterSpacing:2}}>DEMO CODE</div>
                <div className="verify-code">{DEMO_CODE}</div>
                <div style={{fontSize:11,color:"rgba(255,255,255,0.3)"}}>Real email sent in production</div>
              </div>
            )}
            <div className="field" style={{marginTop:16}}>
              <label>Enter Verification Code</label>
              <input className="inp" placeholder="______" value={verifyIn}
                onChange={e=>setVerifyIn(e.target.value)}
                style={{letterSpacing:6,textAlign:"center",fontSize:20}} maxLength={6} />
            </div>
            {err && <div className="err" style={{marginBottom:12}}>{err}</div>}
            <button className="btn-g" onClick={confirmVerify}>VERIFY & CONTINUE</button>
            <button className="btn-ghost" onClick={()=>setVerifying(false)}>Back</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [users,       setUsers]       = useState(SEED_USERS);
  const [currentUser, setCurrentUser] = useState(null);
  const [leagues,     setLeagues]     = useState([makeSeedLeague()]);
  const [tab,         setTab]         = useState("browse");

  // Create league
  const [showCreate,  setShowCreate]  = useState(false);
  const [createStep,  setCreateStep]  = useState("form");
  const [newLg,       setNewLg]       = useState({name:"",entryFee:"",maxTeams:8,payMethod:PAY_METHODS[0]});
  const [createdLg,   setCreatedLg]   = useState(null);

  // Join league
  const [joining,     setJoining]     = useState(null);
  const [joinStep,    setJoinStep]    = useState("form");
  const [joinForm,    setJoinForm]    = useState({teamName:"",payMethod:PAY_METHODS[0]});

  // Join by code
  const [codeIn,      setCodeIn]      = useState("");
  const [codeLg,      setCodeLg]      = useState(null);
  const [codeErr,     setCodeErr]     = useState("");

  // Fixtures
  const [fixLgId,     setFixLgId]     = useState(null);
  const [fixTab,      setFixTab]      = useState("group");

  // Standings expand
  const [standLgId,   setStandLgId]   = useState(null);

  // Chat
  const [chatLgId,    setChatLgId]    = useState(null);
  const [chatMsg,     setChatMsg]     = useState("");
  const chatEndRef = useRef(null);

  // Supabase realtime chat subscription
  useEffect(() => {
    if (!USE_SUPABASE || !chatLgId) return;
    const channel = sb.channel(`chat:${chatLgId}`, (record) => {
      setLeagues(prev => prev.map(l => l.id===chatLgId ? {...l, chat:[...l.chat, record]} : l));
    });
    return () => channel.close();
  }, [chatLgId]);

  useEffect(() => { chatEndRef.current?.scrollIntoView({behavior:"smooth"}); }, [chatLgId, leagues]);

  // Load leagues from Supabase on login
  useEffect(() => {
    if (!USE_SUPABASE || !currentUser) return;
    sb.select("leagues","?order=created_at.desc").then(data => {
      if (Array.isArray(data)) setLeagues(data);
    });
  }, [currentUser]);

  // ── helpers ──
  const np = (l) => Math.round(l.entryFee * l.maxTeams * (1 - APP_FEE_PCT));
  const userLeagues = leagues.filter(l => l.teams.some(t=>t.managerId===currentUser?.id) || l.adminId===currentUser?.id);

  // ── Create League ──
  const updateNewLg = useCallback((key,val) => setNewLg(p=>({...p,[key]:val})), []);

  async function submitCreate() {
    setCreateStep("processing");
    const lg = {
      id:uid(), code:uid(), name:newLg.name, adminId:currentUser.id,
      entryFee:Number(newLg.entryFee), maxTeams:newLg.maxTeams,
      teams:[], escrow:0, disbursed:false, status:"open", phase:"group",
      groupFixtures:[], knockoutRounds:[], chat:[], createdAt:todayD(),
    };
    if (USE_SUPABASE) {
      await sb.insert("leagues", {
        id:lg.id, code:lg.code, name:lg.name, admin_id:lg.adminId,
        entry_fee:lg.entryFee, max_teams:lg.maxTeams, escrow:0, disbursed:false,
        status:"open", phase:"group",
      });
    }
    setTimeout(() => { setLeagues(p=>[lg,...p]); setCreatedLg(lg); setCreateStep("done"); }, 1800);
  }

  // ── Join League ──
  const updateJoinForm = useCallback((key,val) => setJoinForm(p=>({...p,[key]:val})), []);

  async function submitJoin(lg) {
    setJoinStep("processing");
    setTimeout(async () => {
      const newTeam = {name:joinForm.teamName, managerId:currentUser.id, managerName:currentUser.name, paid:true};
      setLeagues(prev => prev.map(l => {
        if (l.id!==lg.id) return l;
        const teams = [...l.teams, newTeam];
        const escrow = l.escrow + l.entryFee;
        let updated = {...l, teams, escrow};
        if (teams.length===l.maxTeams) {
          const {groupFixtures,knockoutRounds} = generateFixtures(teams);
          updated = {...updated, status:"active", phase:"group", groupFixtures, knockoutRounds};
        }
        return updated;
      }));
      if (USE_SUPABASE) {
        await sb.insert("team_registrations",{league_id:lg.id,team_name:joinForm.teamName,manager_id:currentUser.id,paid:true});
        await sb.update("leagues",{id:lg.id},{escrow: lg.escrow+lg.entryFee});
      }
      setJoinStep("done");
    }, 2200);
  }

  // ── Score submit ──
  function submitScore(lgId, fxId, h, a) {
    if (h===""||a==="") return;
    setLeagues(prev => prev.map(l => {
      if (l.id!==lgId) return l;
      let gf = l.groupFixtures.map(f => f.id===fxId ? {...f,homeScore:h,awayScore:a,played:true} : f);
      let kr = l.knockoutRounds.map(r => r.map(f => f.id===fxId ? {...f,homeScore:h,awayScore:a,played:true} : f));
      const allGroupDone = gf.every(f=>f.played);
      let phase = l.phase;
      if (allGroupDone && l.phase==="group") {
        const standings = calcGroupStandings(l.teams, gf);
        const advancers = Object.values(standings).flatMap(g=>g.slice(0,2));
        kr = kr.map((round,ri) => ri===0
          ? round.map((m,mi)=>({...m,locked:false,home:advancers[mi*2]?.name||"TBD",away:advancers[mi*2+1]?.name||"TBD"}))
          : round);
        phase = "knockout";
      }
      const allDone = gf.every(f=>f.played) && kr.every(r=>r.every(f=>f.played));
      return {...l, groupFixtures:gf, knockoutRounds:kr, phase, disbursed:allDone};
    }));
  }

  // ── Chat send ──
  async function sendChat() {
    if (!chatMsg.trim()||!chatLgId) return;
    const msg = {userId:currentUser.id,userName:currentUser.name,text:chatMsg.trim(),time:nowT()};
    if (USE_SUPABASE) {
      await sb.insert("chat_messages",{league_id:chatLgId,user_id:currentUser.id,user_name:currentUser.name,text:chatMsg.trim()});
    }
    setLeagues(prev=>prev.map(l=>l.id===chatLgId?{...l,chat:[...l.chat,msg]}:l));
    setChatMsg("");
  }

  // ── Find by code ──
  function findCode() {
    setCodeErr(""); setCodeLg(null);
    const found = leagues.find(l=>l.code===codeIn.toUpperCase()||l.id===codeIn.toUpperCase());
    if (!found) { setCodeErr("League not found. Check your code."); return; }
    if (found.teams.length>=found.maxTeams) { setCodeErr("This league is already full."); return; }
    if (found.teams.some(t=>t.managerId===currentUser.id)) { setCodeErr("You already joined this league."); return; }
    setCodeLg(found);
  }

  // ── Not logged in ──
  if (!currentUser) {
    return <AuthScreen users={users} setUsers={setUsers} setCurrentUser={setCurrentUser} />;
  }

  const chatLg = leagues.find(l=>l.id===chatLgId);
  const fixLg  = leagues.find(l=>l.id===fixLgId);
  const fee    = Number(newLg.entryFee);
  const pool   = fee * newLg.maxTeams;
  const cut    = Math.round(pool * APP_FEE_PCT);
  const net    = pool - cut;

  return (
    <div className="app">
      <style>{S}</style>
      <div className="grid-bg" />
      <div className="z1">

        {/* HEADER */}
        <div className="hdr">
          <div className="hdr-top">
            <div className="logo"><span className="e">e</span><span className="f">Football</span><span className="tz"> TZ</span></div>
            <div className="user-pill" onClick={()=>setCurrentUser(null)}>
              <div className="user-avatar">{currentUser.name[0]}</div>
              <span style={{fontSize:12,color:"rgba(255,255,255,0.6)"}}>{currentUser.name.split(" ")[0]}</span>
              <span className="vbadge">✓</span>
            </div>
          </div>
          <div className="nav">
            {[["browse","Browse"],["myLeagues","My Leagues"],["chat","Chat"],["fixtures","Fixtures"],["join","Join Code"]].map(([id,lbl])=>(
              <button key={id} className={`nb${tab===id?" active":""}`} onClick={()=>setTab(id)}>{lbl}</button>
            ))}
          </div>
        </div>

        {/* ══ BROWSE ══ */}
        {tab==="browse" && (
          <div className="sec">
            <div className={`sb-status ${USE_SUPABASE?"sb-live":"sb-demo"}`}>
              {USE_SUPABASE ? "🟢 Live — Supabase connected" : "🟡 Demo mode — flip USE_SUPABASE to go live"}
            </div>
            <div className="info-pill">
              <span>🔐</span>
              <span>Entry fees are locked in escrow. Admin cannot access them. Prizes auto-pay when the league ends. App takes <strong style={{color:"#00ff8c"}}>5% league fee</strong>.</span>
            </div>
            <button className="btn-g" style={{marginBottom:16}} onClick={()=>{setShowCreate(true);setCreateStep("form");setNewLg({name:"",entryFee:"",maxTeams:8,payMethod:PAY_METHODS[0]});}}>
              + CREATE A LEAGUE (FREE)
            </button>
            <div className="sec-title">Open Leagues</div>
            {leagues.filter(l=>l.teams.length<l.maxTeams&&!l.teams.some(t=>t.managerId===currentUser.id)).map(l=>(
              <LeagueCard key={l.id} league={l} users={users} onJoin={(lg)=>{setJoining(lg);setJoinStep("form");setJoinForm({teamName:"",payMethod:PAY_METHODS[0]});}} netPrize={np(l)} />
            ))}
          </div>
        )}

        {/* ══ MY LEAGUES ══ */}
        {tab==="myLeagues" && (
          <div className="sec">
            <div className="sec-title">My Leagues</div>
            {userLeagues.length===0 && <div style={{textAlign:"center",color:"rgba(255,255,255,0.25)",padding:24,fontSize:13}}>You haven't joined any leagues yet.</div>}
            {userLeagues.map(l => {
              const myTeam = l.teams.find(t=>t.managerId===currentUser.id);
              const isAdmin = l.adminId===currentUser.id;
              const open = standLgId===l.id;
              const standings = l.teams.length>0 ? calcGroupStandings(l.teams, l) : {};
              return (
                <div className="card" key={l.id}>
                  <div className="card-stripe" />
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
                    <div>
                      <div className="card-name">{l.name}</div>
                      <div className="card-sub">{myTeam?`⚽ ${myTeam.name}`:""}{isAdmin?" 👑 Admin":""}</div>
                    </div>
                    <span className={`pbadge ${l.disbursed?"pd":l.phase==="knockout"?"pk":"pg"}`}>
                      {l.disbursed?"DONE":l.phase==="knockout"?"KNOCKOUT":"GROUP STAGE"}
                    </span>
                  </div>
                  <div className="escrow">
                    <span style={{fontSize:22}}>{l.disbursed?"🏆":"🔐"}</span>
                    <div>
                      <div style={{fontSize:11,color:"rgba(255,255,255,0.4)"}}>{l.disbursed?"Prizes Disbursed":"Escrow — Admin Cannot Access"}</div>
                      <div className="escrow-amt">{fmt(l.escrow)}</div>
                    </div>
                  </div>
                  <div style={{display:"flex",gap:8,marginTop:12,flexWrap:"wrap"}}>
                    <button className="btn-outline" onClick={()=>{setFixLgId(l.id);setTab("fixtures");}}>📋 Fixtures</button>
                    <button className="btn-outline" onClick={()=>{setChatLgId(l.id);setTab("chat");}}>💬 Chat</button>
                    <button className="btn-outline" style={{borderColor:"rgba(255,200,0,0.4)",color:"#FFD700"}} onClick={()=>setStandLgId(open?null:l.id)}>📊 Standings</button>
                  </div>
                  {open && Object.entries(standings).map(([gname,rows])=>(
                    <div key={gname} style={{marginTop:12,borderRadius:10,overflow:"hidden",border:"1px solid rgba(255,255,255,0.07)"}}>
                      <div style={{padding:"6px 12px",background:"rgba(0,0,0,0.4)",fontSize:10,letterSpacing:2,color:"rgba(0,200,255,0.6)",textTransform:"uppercase"}}>{gname}</div>
                      <div className="t-hdr"><span>#</span><span>Team</span><span>P</span><span>W</span><span>D</span><span>L</span><span>PTS</span></div>
                      {rows.map((t,i)=>(
                        <div className="t-row" key={t.name} style={i<2?{background:"rgba(0,200,255,0.04)"}:{}}>
                          <span className={`t-rank ${i===0?"g1":i===1?"g2":""}`}>{i+1}</span>
                          <span style={{fontWeight:600,fontSize:12}}>{t.name}</span>
                          <span className="t-num">{t.p}</span><span className="t-num">{t.w}</span>
                          <span className="t-num">{t.d}</span><span className="t-num">{t.l}</span>
                          <span className="t-pts">{t.pts}</span>
                        </div>
                      ))}
                      <div className="qualify-note">↑ Top 2 advance to knockout</div>
                    </div>
                  ))}
                  {l.disbursed && (() => {
                    const all = Object.values(standings).flat().sort((a,b)=>b.pts-a.pts);
                    return [["🥇",0.6,"1st"],["🥈",0.25,"2nd"],["🥉",0.15,"3rd"]].map(([icon,pct,pos],i)=>(
                      <div className="prize-card" key={i} style={{marginTop:i===0?14:8}}>
                        <div style={{fontSize:28,marginBottom:4}}>{icon}</div>
                        <div style={{fontFamily:"Orbitron,monospace",fontSize:13,fontWeight:700,marginBottom:4}}>{all[i]?.name||"TBD"}</div>
                        <div className="prize-amt">{fmt(Math.round(np(l)*pct))}</div>
                        <div style={{fontSize:11,color:"rgba(255,255,255,0.35)",marginTop:3}}>{pos} · Auto-paid via mobile money</div>
                      </div>
                    ));
                  })()}
                </div>
              );
            })}
          </div>
        )}

        {/* ══ CHAT ══ */}
        {tab==="chat" && (
          <div className="chat-root">
            <div className="chat-sel">
              <select className="inp" value={chatLgId||""} onChange={e=>setChatLgId(e.target.value)}>
                <option value="">— Select a league —</option>
                {userLeagues.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            {!chatLg
              ? <div style={{flex:1,display:"flex",alignItems:"center",justifyContent:"center",color:"rgba(255,255,255,0.2)",fontSize:13}}>Select a league to chat</div>
              : <>
                <div className="chat-body">
                  {chatLg.chat.length===0&&<div style={{textAlign:"center",color:"rgba(255,255,255,0.2)",fontSize:13,marginTop:40}}>No messages yet 👋</div>}
                  {chatLg.chat.map((m,i)=>(
                    <div key={i} className={`msg ${m.userId===currentUser.id?"mine":"theirs"}`}>
                      {m.userId!==currentUser.id&&<div className="msg-name">{m.userName}</div>}
                      <div className="msg-bubble">{m.text}</div>
                      <div className="msg-time">{m.time}</div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
                <div className="chat-footer">
                  <input className="chat-inp" placeholder="Type a message..." value={chatMsg}
                    onChange={e=>setChatMsg(e.target.value)}
                    onKeyDown={e=>e.key==="Enter"&&sendChat()} />
                  <button className="chat-send" onClick={sendChat}>SEND</button>
                </div>
              </>
            }
          </div>
        )}

        {/* ══ FIXTURES ══ */}
        {tab==="fixtures" && (
          <div className="sec">
            <div className="sec-title">Fixtures & Results</div>
            <select className="inp" style={{marginBottom:16}} value={fixLgId||""} onChange={e=>setFixLgId(e.target.value)}>
              <option value="">— Select a league —</option>
              {userLeagues.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            {!fixLg
              ? <div style={{textAlign:"center",color:"rgba(255,255,255,0.2)",fontSize:13,padding:24}}>Select a league to view fixtures</div>
              : <>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                  <span className={`pbadge ${fixLg.phase==="knockout"?"pk":"pg"}`}>{fixLg.phase==="knockout"?"⚔️ Knockout":"📊 Group Stage"}</span>
                  <span style={{fontSize:11,color:"rgba(255,255,255,0.3)"}}>{fixLg.teams.length}/{fixLg.maxTeams} teams</span>
                </div>
                <div className="itabs">
                  <button className={`itab${fixTab==="group"?" active":""}`} onClick={()=>setFixTab("group")}>Group Stage</button>
                  <button className={`itab${fixTab==="knockout"?" active":""}`} onClick={()=>setFixTab("knockout")}>Knockout</button>
                </div>
                {fixTab==="group" && (
                  fixLg.groupFixtures.length===0
                    ? <div style={{textAlign:"center",color:"rgba(255,255,255,0.2)",fontSize:13,padding:24}}>Fixtures generate when all {fixLg.maxTeams} teams register</div>
                    : Object.entries(fixLg.groupFixtures.reduce((acc,f)=>({...acc,[f.group]:[...(acc[f.group]||[]),f]}),{})).map(([gname,matches])=>(
                        <div key={gname}>
                          <div className="phase-title">{gname}</div>
                          {matches.map(f=><FxRow key={f.id} fx={f} isAdmin={fixLg.adminId===currentUser.id} lgId={fixLg.id} onScoreSubmit={submitScore} />)}
                        </div>
                      ))
                )}
                {fixTab==="knockout" && (
                  fixLg.knockoutRounds.length===0
                    ? <div style={{textAlign:"center",color:"rgba(255,255,255,0.2)",fontSize:13,padding:24}}>Knockout unlocks after group stage</div>
                    : fixLg.knockoutRounds.map((round,ri)=>(
                        <div key={ri}>
                          <div className="phase-title">{round[0]?.round||`Round ${ri+1}`}</div>
                          {round.map(f=><FxRow key={f.id} fx={f} isAdmin={fixLg.adminId===currentUser.id} lgId={fixLg.id} onScoreSubmit={submitScore} />)}
                        </div>
                      ))
                )}
              </>
            }
          </div>
        )}

        {/* ══ JOIN BY CODE ══ */}
        {tab==="join" && (
          <div className="sec">
            <div className="sec-title">Join by League Code</div>
            <div className="code-box">
              <div style={{fontSize:11,color:"rgba(255,200,0,0.6)",letterSpacing:3,marginBottom:12,fontFamily:"Orbitron,monospace"}}>ENTER LEAGUE CODE</div>
              <input className="code-inp" placeholder="ABC123" value={codeIn}
                onChange={e=>{setCodeIn(e.target.value.toUpperCase());setCodeErr("");setCodeLg(null);}}
                maxLength={6} />
            </div>
            {codeErr&&<div className="err" style={{marginBottom:12}}>{codeErr}</div>}
            <button className="btn-g" onClick={findCode} disabled={codeIn.length<4}>FIND LEAGUE</button>
            {codeLg&&(
              <div className="card" style={{marginTop:20}}>
                <div className="card-stripe" />
                <div className="card-name">{codeLg.name}</div>
                <div className="card-sub" style={{marginBottom:12}}>#{codeLg.code} · {codeLg.teams.length}/{codeLg.maxTeams} teams</div>
                <div className="cstats">
                  <div className="cstat"><div className="cstat-l">Entry</div><div className="cstat-v">{fmt(codeLg.entryFee)}</div></div>
                  <div className="cstat"><div className="cstat-l">Net Prize</div><div className="cstat-v" style={{color:"#FFD700"}}>{fmt(np(codeLg))}</div></div>
                  <div className="cstat"><div className="cstat-l">Slots Left</div><div className="cstat-v" style={{color:"#00ff8c"}}>{codeLg.maxTeams-codeLg.teams.length}</div></div>
                </div>
                <div className="escrow">
                  <span style={{fontSize:22}}>🔐</span>
                  <div><div style={{fontSize:11,color:"rgba(255,255,255,0.4)"}}>Escrow Balance</div><div className="escrow-amt">{fmt(codeLg.escrow)}</div></div>
                </div>
                <button className="btn-g" style={{marginTop:12}} onClick={()=>{setJoining(codeLg);setJoinStep("form");setJoinForm({teamName:"",payMethod:PAY_METHODS[0]});setTab("browse");}}>
                  PAY & JOIN THIS LEAGUE
                </button>
              </div>
            )}
          </div>
        )}

      </div>{/* end z1 */}

      {/* ══ CREATE LEAGUE MODAL ══ */}
      {showCreate&&(
        <div className="overlay" onClick={e=>e.target===e.currentTarget&&setShowCreate(false)}>
          <div className="modal">
            <div className="m-handle" />
            {createStep==="form"&&<>
              <div className="m-title" style={{color:"#00ff8c"}}>🏟️ Create a League</div>
              <div className="m-sub">Free to create. Set your own entry fee. App keeps 5% league fee from the prize pool.</div>
              <div className="field">
                <label>League Name</label>
                <input className="inp" placeholder="e.g. Dar Street Cup 2025" value={newLg.name} onChange={e=>updateNewLg("name",e.target.value)} />
              </div>
              <div className="field">
                <label>Max Teams</label>
                <div className="size-opts">
                  {TEAM_SIZES.map(s=>(
                    <div key={s} className={`size-opt${newLg.maxTeams===s?" sel":""}`} onClick={()=>updateNewLg("maxTeams",s)}>
                      <div className="size-opt-n">{s}</div><div className="size-opt-l">Teams</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>Entry Fee per Team (TZS — min 500)</label>
                <input className="inp" type="number" placeholder="e.g. 5000" value={newLg.entryFee} onChange={e=>updateNewLg("entryFee",e.target.value)} />
                {fee>0&&fee<MIN_ENTRY&&<div className="err">Minimum is TZS 500</div>}
              </div>
              {fee>=MIN_ENTRY&&(
                <div className="sum">
                  <SumRow label="Total Prize Pool" value={fmt(pool)} />
                  <SumRow label="5% League Fee" value={"- "+fmt(cut)} color="#ff4466" />
                  <SumRow label="🏆 Winners Prize" value={fmt(net)} color="#FFD700" />
                  <div style={{marginTop:10,display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:6}}>
                    {[["🥇 1st",0.6],["🥈 2nd",0.25],["🥉 3rd",0.15]].map(([pos,pct])=>(
                      <div key={pos} style={{background:"rgba(0,0,0,0.3)",borderRadius:8,padding:"8px 4px",textAlign:"center"}}>
                        <div style={{fontSize:11}}>{pos}</div>
                        <div style={{fontFamily:"Orbitron,monospace",fontSize:11,color:"#FFD700",marginTop:3}}>{fmt(Math.round(net*pct))}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <button className="btn-g" onClick={()=>setCreateStep("confirm")} disabled={!newLg.name||fee<MIN_ENTRY}>REVIEW & PUBLISH</button>
              <button className="btn-ghost" onClick={()=>setShowCreate(false)}>Cancel</button>
            </>}
            {createStep==="confirm"&&<>
              <div className="m-title">Confirm League</div>
              <div className="m-sub">Your league goes live immediately after publishing.</div>
              <div className="sum">
                <SumRow label="Name" value={newLg.name} />
                <SumRow label="Max Teams" value={newLg.maxTeams+" teams"} />
                <SumRow label="Entry Fee" value={fmt(fee)} color="#00ff8c" />
                <SumRow label="Net Prize Pool" value={fmt(net)} color="#FFD700" />
              </div>
              <div className="info-pill"><span>🔐</span><span>All entry fees go to escrow. You cannot access them as admin. Winners are auto-paid when all fixtures are played.</span></div>
              <button className="btn-g" onClick={submitCreate}>PUBLISH LEAGUE</button>
              <button className="btn-ghost" onClick={()=>setCreateStep("form")}>Back</button>
            </>}
            {createStep==="processing"&&<Processing color="#00ff8c" label="CREATING LEAGUE" sub="Setting up escrow & fixture engine..." />}
            {createStep==="done"&&createdLg&&(
              <div className="suc">
                <div className="suc-icon">🏟️</div>
                <div className="suc-title">LEAGUE LIVE!</div>
                <div className="suc-sub">Share your code with players.<br />They join from Browse or Join Code tab.</div>
                <div className="suc-code">{createdLg.code}</div>
                <button className="btn-g" style={{marginTop:22}} onClick={()=>{setShowCreate(false);setTab("myLeagues");}}>VIEW MY LEAGUES</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══ JOIN MODAL ══ */}
      {joining&&(
        <div className="overlay" onClick={e=>e.target===e.currentTarget&&setJoining(null)}>
          <div className="modal">
            <div className="m-handle" />
            {joinStep==="form"&&<>
              <div className="m-title" style={{color:"#00ff8c"}}>⚽ Join {joining.name}</div>
              <div className="m-sub">#{joining.code} · Entry: <strong style={{color:"#FFD700"}}>{fmt(joining.entryFee)}</strong></div>
              <div className="field">
                <label>Your Team Name</label>
                <input className="inp" placeholder="e.g. Dar Warriors FC" value={joinForm.teamName} onChange={e=>updateJoinForm("teamName",e.target.value)} />
              </div>
              <div className="field">
                <label>Pay With</label>
                <PayMethodPicker selected={joinForm.payMethod} onChange={pm=>updateJoinForm("payMethod",pm)} />
              </div>
              <div style={{borderRadius:12,padding:14,marginBottom:16,background:`${joinForm.payMethod.color}12`,border:`1px solid ${joinForm.payMethod.color}35`}}>
                <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}>
                  <span style={{fontFamily:"Orbitron,monospace",fontSize:13,fontWeight:700,color:joinForm.payMethod.color}}>{joinForm.payMethod.icon} {joinForm.payMethod.name}</span>
                  <span style={{fontSize:10,color:"rgba(255,255,255,0.3)",letterSpacing:1}}>ESCROW SECURED</span>
                </div>
                <div style={{fontFamily:"Orbitron,monospace",fontSize:24,fontWeight:900,color:joinForm.payMethod.color,margin:"6px 0 4px"}}>{fmt(joining.entryFee)}</div>
                <div style={{fontSize:11,color:"rgba(255,255,255,0.35)"}}>Funds locked in escrow. Admin has no access.<br />Paying from: <strong style={{color:"#fff"}}>{currentUser.phone}</strong></div>
              </div>
              <button className="btn-g"
                style={{background:`linear-gradient(135deg,${joinForm.payMethod.color},${joinForm.payMethod.color}99)`,boxShadow:`0 4px 20px ${joinForm.payMethod.glow}`}}
                onClick={()=>submitJoin(joining)} disabled={!joinForm.teamName}>
                PAY {fmt(joining.entryFee)} & JOIN
              </button>
              <button className="btn-ghost" onClick={()=>setJoining(null)}>Cancel</button>
            </>}
            {joinStep==="processing"&&<Processing color={joinForm.payMethod.color} label="PROCESSING PAYMENT" sub={`Enter your ${joinForm.payMethod.name} PIN\nto confirm the payment prompt.`} />}
            {joinStep==="done"&&(
              <div className="suc">
                <div className="suc-icon">✅</div>
                <div className="suc-title">YOU'RE IN!</div>
                <div className="suc-sub">
                  <strong style={{color:"#fff"}}>{joinForm.teamName}</strong> registered in<br />
                  <strong style={{color:"#00ff8c"}}>{joining.name}</strong><br /><br />
                  Fixtures auto-generate when full.<br />Prizes auto-paid when league ends.
                </div>
                <div className="suc-code">{fmt(joining.entryFee)} LOCKED 🔐</div>
                <button className="btn-g" style={{marginTop:22}} onClick={()=>{setJoining(null);setTab("myLeagues");}}>VIEW MY LEAGUE</button>
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

/*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  SUPABASE SETUP GUIDE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

1. Go to https://supabase.com → New Project → Tanzania region (or closest)

2. Paste this SQL in the SQL Editor:

create table profiles (
  id uuid references auth.users primary key,
  name text, phone text, pay_method text, verified boolean default false,
  created_at timestamptz default now()
);
create table leagues (
  id text primary key, code text unique, name text, admin_id uuid references profiles,
  entry_fee int, max_teams int, escrow int default 0, disbursed boolean default false,
  status text default 'open', phase text default 'group',
  group_fixtures jsonb default '[]', knockout_rounds jsonb default '[]',
  created_at timestamptz default now()
);
create table team_registrations (
  id uuid default gen_random_uuid() primary key,
  league_id text references leagues, team_name text,
  manager_id uuid references profiles, paid boolean default false,
  created_at timestamptz default now()
);
create table chat_messages (
  id uuid default gen_random_uuid() primary key,
  league_id text references leagues, user_id uuid references profiles,
  user_name text, text text, created_at timestamptz default now()
);

-- Row Level Security (everyone can read leagues, only owner can write)
alter table leagues enable row level security;
create policy "public read" on leagues for select using (true);
create policy "admin insert" on leagues for insert with check (auth.uid() = admin_id);

-- Enable Realtime for chat
alter publication supabase_realtime add table chat_messages;

3. Go to Settings → API → copy:
   - Project URL   → paste as SUPABASE_URL above
   - anon key      → paste as SUPABASE_ANON above

4. Set USE_SUPABASE = true at the top of this file

5. For real AzamPay payments (Tanzania M-Pesa/Tigo/Airtel):
   - Sign up at https://azampay.co.tz
   - Use their Checkout API to trigger STK push
   - Call from a backend (Supabase Edge Function) to keep API keys secret

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
*/
