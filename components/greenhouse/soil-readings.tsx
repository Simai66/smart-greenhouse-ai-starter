import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { LiveSensor } from "@/lib/sensor-api";

export function SoilReadings({ sensors, loading, error, online, onRefresh }: {
  sensors: LiveSensor[];
  loading: boolean;
  error: string;
  online: boolean;
  onRefresh: () => void;
}) {
  const soilSensors = sensors.filter((sensor) => sensor.metric === "soil_moisture");

  return (
    <Card className="shadow-none">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">ความชื้นดินล่าสุด</h2>
        <Button variant="outline" className="min-h-11" disabled={loading || !online} onClick={onRefresh}>
          รีเฟรชค่าเซ็นเซอร์
        </Button>
      </CardHeader>
      <CardContent aria-live="polite">
        {loading ? <p className="text-sm text-muted-foreground">กำลังโหลดค่าเซ็นเซอร์</p>
          : error ? <p className="text-sm text-destructive">โหลดค่าเซ็นเซอร์ไม่ได้ · {error}</p>
          : soilSensors.length === 0 ? <p className="text-sm text-muted-foreground">ยังไม่มีเซ็นเซอร์ความชื้นดินที่ลงทะเบียน</p>
          : <ul className="divide-y">
            {soilSensors.map((sensor) => {
              const reading = sensor.latest;
              const status = !sensor.enabled ? "ปิดใช้งาน"
                : !reading ? "ยังไม่มีค่าที่บันทึก"
                : reading.quality === "invalid" ? "ค่าใช้ไม่ได้"
                : sensor.freshness === "stale" || !online ? "ข้อมูลเก่า"
                : "ข้อมูลสด ณ เวลาที่โหลด";
              return (
                <li key={sensor.sensorId} className="flex flex-wrap justify-between gap-2 py-3">
                  <div>
                    <p className="font-medium">{sensor.name}{sensor.measurementPointPortKey ? ` · จุด ${sensor.measurementPointPortKey}` : ""}</p>
                    <p className="text-sm text-muted-foreground">{status}{reading?.quality === "suspect" ? " · ต้องตรวจสอบค่า" : ""}</p>
                    {reading ? <p className="text-sm text-muted-foreground"><time dateTime={reading.sampledAt}>{new Date(reading.sampledAt).toLocaleString("th-TH")}</time> · {reading.source} · config {reading.configVersion === null ? "ไม่ระบุ" : `v${reading.configVersion}`}</p> : null}
                  </div>
                  <p className="font-semibold tabular-nums">
                    {reading && reading.quality !== "invalid" ? `${reading.value.toLocaleString("th-TH")} ${reading.unit === "percent" ? "%" : reading.unit}` : "—"}
                  </p>
                </li>
              );
            })}
          </ul>}
      </CardContent>
    </Card>
  );
}
