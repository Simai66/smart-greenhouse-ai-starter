"use client";

import { useEffect, useState } from "react";
import { SoilReadings } from "@/components/greenhouse/soil-readings";
import { PILOT_GREENHOUSE_ID } from "@/lib/greenhouse-scope";
import { sensorApi, type LiveSensor } from "@/lib/sensor-api";

export function ReadOnlyDashboard() {
  const [sensors, setSensors] = useState<LiveSensor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const syncOnline = () => setOnline(navigator.onLine);

    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    void loadReadings(controller.signal);

    return () => {
      controller.abort();
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  async function loadReadings(signal?: AbortSignal) {
    try {
      const readings = await sensorApi.list(PILOT_GREENHOUSE_ID, signal);
      if (signal?.aborted) return;
      setSensors(readings);
      setError("");
    } catch {
      if (signal?.aborted) return;
      setError("ตรวจการเชื่อมต่อหรือสิทธิ์เข้าใช้งาน แล้วลองใหม่");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  return (
    <main className="mx-auto min-h-svh w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <header>
        <p className="page-kicker">GH-01 · อ่านอย่างเดียว</p>
        <h1 className="mt-2 text-3xl font-semibold">ข้อมูลโรงเรือน</h1>
        {!online ? <p role="status" className="mt-2 text-sm text-muted-foreground">ออฟไลน์</p> : null}
      </header>
      <SoilReadings sensors={sensors} loading={loading} error={error} online={online} onRefresh={() => {
        setLoading(true);
        void loadReadings();
      }} />
    </main>
  );
}
