# แผน Go Live เว็บ GH-01 แบบอ่านอย่างเดียว

**เป้าหมาย** เปิดเว็บให้ผู้ได้รับอนุญาตติดตามค่าล่าสุดของ GH-01 ผ่าน Cloudflare Access บน URL ใช้งานจริง พร้อมหลักฐาน QA และทางถอย

**การออกแบบ** ใช้ Worker/D1 และ API เซ็นเซอร์เดิม เพิ่มโหมดอ่านอย่างเดียวที่บังคับทั้งที่ Worker และ UI เปิดเฉพาะ Dashboard และข้อมูลวัด A/B จาก D1 ต้นทางเดียว เส้นทางส่งข้อมูลจาก Pi อยู่กับ Worker ingestion ที่ได้รับอนุญาตแยกจากเว็บสำหรับผู้ใช้

**เกณฑ์อ้างอิง** [PM release readiness](../../feature-cards/2026-08-11-pm-release-readiness.md) และ [ผล Local QA](2026-12-07-web-phase.md)

**ขอบเขตแรก** ค่าล่าสุด, เวลา, หน่วย, source, config version, fresh/stale/missing, ล็อกอิน และรีเฟรช กราฟย้อนหลัง, AI, ระบบแจ้งเตือน, การแก้ config และการควบคุมอุปกรณ์เป็นงานหลังเปิดเว็บ สำหรับ demo preview ให้ใช้ fixture แยกและป้ายเดโม

## Task 1 — ระบุปลายทางและเตรียมเวอร์ชันที่ตรวจย้อนกลับได้

**Owner** Main agent และผู้ดูแล Cloudflare

- [ ] แยกเฉพาะ diff หน้าเว็บและ QA ที่ตั้งใจส่งจาก working tree ปัจจุบัน สร้าง release candidate ที่ระบุ Git SHA ชัดเจน เก็บงาน firmware/edge ที่ยังไม่อยู่ใน scope ไว้ตามเดิม
- [ ] ทำ inventory แบบอ่านอย่างเดียวเพื่อยืนยัน Worker, hostname, D1 ที่รับข้อมูล GH-01, migration ที่ใช้แล้ว, Access app และเวอร์ชันที่ใช้อยู่ ใช้ `wrangler.staging.jsonc` เป็นจุดอ้างอิงของ Staging และยืนยันค่าจริงก่อนใช้
- [ ] ระบุคนรับผิดชอบ Access, ingestion และ rollback พร้อมระบุ D1 ที่จะอ่านจริง หลีกเลี่ยงการย้ายหรือเติมข้อมูลลง Production เพื่อให้เห็นค่าบนหน้าเว็บ

**ผ่านเมื่อ** ระบุ SHA, Worker/URL, D1, Access app และเจ้าของระบบได้ครบ และระบุได้ว่ามีค่าจริงใน scope GH-01 หรือยัง

## Task 2 — บังคับ read-only ที่ Worker และหน้าเว็บ

**Owner** Backend → Frontend → QA

- [ ] เขียน contract สำหรับ release mode ก่อนแก้ โหมดนี้อนุญาตการอ่าน Dashboard, assets, account และเซ็นเซอร์ GH-01 ที่จำเป็นเท่านั้น ส่วน browser mutation และ agent ingress ต้องถูกปฏิเสธบนเว็บ release โดยมี test ยืนยันแม้ส่ง request ตรง
- [ ] แตะ `worker/index.ts` และ config สำหรับ release ตาม contract ให้โหมดปฏิเสธเป็นค่าเริ่มต้นเมื่อ scope/identity ไม่ครบและไม่ตั้ง scheduled job ที่เขียน D1 สำหรับ viewer deployment เจ้าของระบบต้องรักษา ingestion เดิมและ retention ที่เกี่ยวข้อง
- [ ] แตะ `components/greenhouse/greenhouse-app.tsx` และ Dashboard views ตามที่จำเป็น ให้ผู้ใช้เห็นว่ากำลังดูข้อมูล GH-01 แบบอ่านอย่างเดียว แสดงเฉพาะข้อมูลที่มาจาก API และเอาคำสั่งเดโม/การแก้ไขออกจาก flow release
- [ ] ใช้ Cloudflare Access allowlist และ viewer roles สำหรับผู้ใช้ชุดแรก ตรวจว่าไม่มี role mapping ที่ให้สิทธิ์เขียนบนเว็บ release

**ผ่านเมื่อ** local Worker tests ยืนยัน viewer อ่าน GH-01 ได้, identity ว่างถูกปฏิเสธ, GH อื่นถูกปฏิเสธ, browser writes ถูกปฏิเสธ และ UI ไม่มีปุ่มสั่งงานในโหมดนี้ รัน lint, typecheck, full test และ D1 smoke

## Task 3 — Staging smoke กับข้อมูลจริง

**Owner** ผู้ดูแล Cloudflare และ Pi พร้อม QA

- [ ] ใช้ SHA จาก Task 1 ตรวจ Access ใน private browser ด้วยบัญชี viewer ที่อนุมัติแล้ว ทดสอบ unauthenticated, denied account และการเรียก API ตรงตาม scope ใน Task 2
- [ ] ตรวจ migration list และ D1 binding ก่อน deploy ใช้ backup/point-in-time recovery และขออนุญาตแยกหากต้อง apply migration ตรวจเฉพาะส่วนที่จำเป็นสำหรับเว็บ read-only
- [ ] ให้เจ้าของ Pi ยืนยัน sample A/B ผ่านเส้นทาง ESP32 → Pi → Worker ingestion → D1 → เว็บ เทียบช่อง ค่า เวลา หน่วย และ config version กับข้อมูลต้นทาง ตรวจกรณี stale และ missing โดยไม่หยุดอุปกรณ์ Production
- [ ] ตรวจ UI มือถือ/เดสก์ท็อป, keyboard, focus, empty/error/offline และรวบรวมหลักฐานจาก Staging จัดการข้อพบระดับ blocker/major ก่อนทบทวน release gate

**ผ่านเมื่อ** QA ลงผล login/deny, A/B และ scope/readonly จาก Staging ของ SHA เดียวกัน ถ้า GH-01 ยังไม่มีข้อมูลจริง ปล่อยได้เฉพาะ preview ที่บอกว่าเดโมหรือสถานะรอข้อมูลอย่างชัดเจน และยังไม่ให้ Go สำหรับ monitoring จริง

## Task 4 — Production rollout และ rollback

**Owner** ผู้ดูแล Cloudflare รับผิดชอบ rollout/rollback และ PM ตัดสิน Go

- [ ] บันทึก SHA, ผล QA, Worker version เดิม, D1 restore point, Access allowlist และคนเฝ้าดู วัด 5xx, สถานะ Access ที่ไม่คาดไว้ และ freshness ของ GH-01 เทียบกับ Staging
- [ ] ขออนุญาตชัดเจนสำหรับการเปลี่ยน Production จากนั้นเปิด URL จริงให้ผู้ใช้ชุดแรกผ่าน Access และ smoke ซ้ำทันที
- [ ] หาก login/use case หลักเสีย, มีการเขียนจาก viewer, ข้อมูลข้าม scope หรือค่า A/B ผิด ให้หยุด rollout และคืน Worker version ที่ผ่านเกณฑ์ ถ้าเป็น URL ใหม่ที่ยังไม่มีเวอร์ชันปลอดภัย ให้ปิดการเข้าถึงผ่าน Access ก่อนแก้ และยืนยันอีกครั้งว่า ingestion ยังเดินต่อ
- [ ] บันทึกผลจริง และเปิดสิทธิ์เพิ่มเมื่อ PM รับรองหลักฐาน

**คำตัดสิน** Read-only GO เมื่อ Task 1–4 ผ่าน release gate ตามขอบเขตนี้และมีการอนุมัติ Production แยก ส่วนการสั่งอุปกรณ์จริงต้องมี acknowledgement/audit และการตรวจ hardware interlock ตาม active feature card ก่อนเปิด

## หลักฐานระหว่างดำเนิน Goal

- อ่านรายการ deployment ของ Staging ผ่าน Wrangler login เดิมสำเร็จ เวอร์ชันล่าสุดจากรายการคือ `71842784-60a1-4b93-a08a-fec8b6ec80f2` และการเปิด URL Staging โดยไม่มี session ได้ HTTP 302
- อ่าน Staging D1 สำหรับ GH-01 พบ 204 readings ของอุณหภูมิ ค่าสุดท้าย 2026-08-15T10:16:51Z และ edge-agent heartbeat ล่าสุด 2026-08-15T11:25:21.230Z ไม่มี config หรือ readings ความชื้นดิน A/B ส่วน Preview D1 ไม่มีตาราง `sensor_readings` ณ เวลาที่ตรวจ
- เพิ่ม contract `docs/feature-cards/2026-12-07-gh01-read-only.md`, gate ใน Worker, Dashboard ที่อ่านอย่างเดียว และ config ตัวอย่าง `wrangler.read-only.example.jsonc` ยังไม่มี release SHA หรือปลายทาง Viewer ที่ได้รับอนุญาต
- ผ่าน lint, TypeScript, production build, full test และ smoke ของ Worker ทั้งโหมดปัจจุบันและโหมดอ่านอย่างเดียวบน loopback ยังต้องยืนยัน Access allow ผ่านบัญชีจริง และทดสอบข้อมูลจาก Pi/ESP32 บน Staging
- ตรวจ Pi แบบอ่านอย่างเดียวผ่าน SSH alias `pi5` ได้แล้ว เครื่องรัน `verdant-gateway.service` โดยเก็บข้อมูลใน SQLite ภายในเครื่อง โค้ด gateway ที่ติดตั้งไม่มี cloud telemetry route หรือ outbox จากการตรวจ source ใน working directory ของ service
- SQLite มี 498 records จาก ESP32-01 และ 469 records ที่มีค่าทั้งช่อง A/B ตัวอย่างล่าสุด 2026-12-05T08:34:40.563599Z ใช้ยืนยันรูปแบบ payload เดิมเท่านั้น ให้เปิด ESP32 ส่งตัวอย่างใหม่เพื่อยืนยัน Staging เพราะ API รับตัวอย่างย้อนหลังสูงสุด 24 ชั่วโมง
- Staging migration list ตอบว่าไม่มี migration ค้าง มี agent PI-GH-01 แต่ไม่มี measurement point ของ GH-01 ไม่มีชื่อ secret สำหรับ service AUD หรือ service-token binding ในรายการ Wrangler ของ Staging ตรวจค่าจริงไม่ได้จาก secret list
- ทดสอบ Python edge-agent 41 เคสผ่าน รวม firmware POST, calibration, dedupe และ mapping 1A/1B และ Wrangler package dry-run ผ่านด้วย config Viewer และ Staging D1 binding โดยไม่มีการ deploy
- ลำดับ commissioning ที่เสนอหลังได้รับอนุญาต ตรวจ Access Service Auth และกำหนด credentials ให้ ingest Worker ก่อน จากนั้นลงทะเบียน GH-01 จุด A/B และ sensor config ผ่าน admin flow ให้ Pi Edge Agent ใช้ listener/volume แยกโดยคง gateway เดิม และทดสอบแบบ sensor-only ที่ไม่ผูก actuator จริง ยืนยัน ESP32-01 A/B ด้วยตัวอย่างใหม่ก่อนเปลี่ยนเส้นทางถาวร คง endpoint เดิมสำหรับ rollback ก่อนเริ่มงานบน Pi หรือ Staging
- เพิ่มโหมด Pi Edge Agent `GREENHOUSE_TELEMETRY_ONLY=1` สำหรับ commissioning แบบ side-by-side ใช้เฉพาะ firmware telemetry, sensor config และ heartbeat พร้อมทดสอบว่าข้าม simulator, command polling, automation และ outbox งานภาพโดยรักษารายการที่ไม่ส่งไว้ ทดสอบ Python ผ่าน 42 เคส
- งานที่ต้องได้รับอนุญาตก่อนเริ่ม: เปลี่ยน Access Service Auth และเขียน config จุดวัดบน Staging, ติดตั้ง agent พอร์ต/volume แยกบน Pi และส่งตัวอย่างใหม่จาก ESP32 เข้าพอร์ตนั้น หลังผ่านแล้วจึงขออนุญาต Production แยก
- เพิ่ม integration test ของ release artifact เข้า `npm test` แล้ว ใช้ JWT ที่เซ็นจริงจากกุญแจทดสอบ, JWKS จำลอง และ D1 ชั่วคราว ตรวจว่า viewer ได้ 200 พร้อมค่า A/B และสถานะ stale/missing, ได้ 403 เมื่อขอ GH-02, 401 เมื่อ AUD ผิด และ 405 เมื่อขอเขียน ชุดทดสอบเต็มผ่าน
- ตรวจ Staging `GET /api/agent/config` แบบไม่มี credential ได้ 302 ยังไม่ยืนยัน Service Auth ด้วย credential จริง ตรวจ SQLite บน Pi ซ้ำแล้วจำนวนและเวลาล่าสุดยังเท่าเดิม (498 records, ล่าสุด 2026-12-05T08:34:40.563599Z) ต้องใช้ตัวอย่างใหม่หลัง commissioning
- Playwright ตรวจ Viewer build บน Worker จริงในเครื่องที่ 390 และ 1440 px รีเฟรชด้วย Enter ได้ ปุ่มสูง 44 px, ไม่มี horizontal overflow และพบปุ่มเดียวคือรีเฟรช ตรวจ 401 จริงจาก Worker, จำลอง response A/B, 503 และ browser offline โดยปุ่มถูกปิดเมื่อออฟไลน์ QA นี้ใช้ telemetry fixture ใน browser สำหรับ UI เท่านั้น และยังต้องลงผลกับ Staging หลังได้รับอนุญาต
- ตั้งค่า Staging D1 หลังได้รับอนุญาต: เพิ่มเฉพาะโหนด ESP32-01, จุด A/B และ soil configs ที่ผูก PI-GH-01 ตรวจกลับทั้งสองจุดเป็น percent และยังมี 0 readings เก็บ D1 Time Travel bookmark ก่อนเขียนไว้ในบันทึกการดำเนินงาน ห้ามใช้ restore เพื่อย้อนข้อมูลร่วมโดยไม่มีการประเมินผลกระทบ
- เตรียมไฟล์ Pi Edge Agent จาก release commit `6eb36e2` ในโฟลเดอร์ staging แยกบน Pi ตรวจ Python compile ผ่านและพบ Pillow แล้ว gateway เดิมยัง active รอ Service Auth ก่อนเริ่ม agent และส่งตัวอย่าง ESP32 ใหม่
