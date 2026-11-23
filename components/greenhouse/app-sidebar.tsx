"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import {
  Activity,
  Bell,
  Bot,
  Cpu,
  LayoutDashboard,
  Settings,
  Sprout,
  UserRound,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  navigationItems,
  type GreenhousePageId,
} from "@/lib/greenhouse-presentation";
import type { DemoGreenhouse } from "@/lib/greenhouse-demo-store";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type AccountProfile = {
  user: { email: string; displayName: string | null; role: "viewer" | "operator" | "admin" };
  greenhouseIds: string[];
  logoutUrl: string;
};

function isAccountProfile(value: unknown): value is AccountProfile {
  if (!value || typeof value !== "object") return false;
  const profile = value as Partial<AccountProfile>;
  return Boolean(
    profile.user &&
    typeof profile.user.email === "string" &&
    (profile.user.displayName === null || typeof profile.user.displayName === "string") &&
    ["viewer", "operator", "admin"].includes(profile.user.role) &&
    Array.isArray(profile.greenhouseIds) &&
    profile.greenhouseIds.every((id) => typeof id === "string") &&
    typeof profile.logoutUrl === "string" &&
    profile.logoutUrl.startsWith("/") &&
    !profile.logoutUrl.startsWith("//"),
  );
}

function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "unauthenticated" | "unavailable" | "error">("idle");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/me", {
      cache: "no-store",
      credentials: "same-origin",
      headers: { "X-Requested-With": "XMLHttpRequest" },
      signal: controller.signal,
    }).then(async (response) => {
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        setStatus("unauthenticated");
        return;
      }
      if (response.status === 503) {
        setStatus("unavailable");
        return;
      }
      if (!response.ok) {
        setStatus("error");
        return;
      }
      const value: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (!isAccountProfile(value)) {
        setStatus("error");
        return;
      }
      setProfile(value);
      setStatus("ready");
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setStatus("error");
    });
    return () => controller.abort();
  }, [open]);

  const roleLabels = { viewer: "ผู้ชม", operator: "ผู้ปฏิบัติงาน", admin: "ผู้ดูแลระบบ" };
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setProfile(null);
      setStatus("loading");
    }
  };
  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton tooltip="บัญชีผู้ใช้" aria-label="เปิดเมนูบัญชีผู้ใช้" className="min-h-11">
          <UserRound aria-hidden="true" />
          <span>{profile?.user.displayName ?? profile?.user.email ?? "บัญชีผู้ใช้"}</span>
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        {status === "loading" ? <DropdownMenuLabel>กำลังโหลดข้อมูลบัญชี…</DropdownMenuLabel> : null}
        {status === "ready" && profile ? <>
          <DropdownMenuLabel className="grid gap-1">
            {profile.user.displayName && profile.user.displayName !== profile.user.email ? <span className="truncate">{profile.user.displayName}</span> : null}
            <span className="truncate text-xs font-normal text-muted-foreground">{profile.user.email}</span>
            <span className="text-xs font-normal text-muted-foreground">บทบาท: {roleLabels[profile.user.role]}</span>
            <span className="text-xs font-normal text-muted-foreground">ขอบเขต pilot: {profile.greenhouseIds.join(", ") || "ไม่มีโรงเรือน"}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => window.location.assign(profile.logoutUrl)}>ออกจากระบบ</DropdownMenuItem>
        </> : null}
        {status === "unauthenticated" ? <>
          <DropdownMenuLabel>Session หมดอายุหรือไม่ได้เข้าสู่ระบบ</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => window.location.assign(window.location.href)}>เข้าสู่ระบบอีกครั้ง</DropdownMenuItem>
        </> : null}
        {status === "unavailable" ? <DropdownMenuLabel>ระบบตรวจสอบบัญชีไม่พร้อมใช้งาน</DropdownMenuLabel> : null}
        {status === "error" ? <DropdownMenuLabel>โหลดข้อมูลบัญชีไม่สำเร็จ ลองเปิดเมนูอีกครั้ง</DropdownMenuLabel> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const iconMap = {
  dashboard: LayoutDashboard,
  plants: Sprout,
  ai: Bot,
  devices: Cpu,
  analytics: Activity,
  alerts: Bell,
  settings: Settings,
} as const;

export function AppSidebar({
  activePage,
  openAlerts,
  online,
  onNavigate,
  greenhouse,
}: {
  activePage: GreenhousePageId;
  openAlerts: number;
  online: boolean;
  onNavigate: (page: GreenhousePageId) => void;
  greenhouse: DemoGreenhouse;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const navigate = (page: GreenhousePageId) => {
    onNavigate(page);
    if (isMobile) setOpenMobile(false);
  };
  return (
    <Sidebar collapsible="icon" className="border-r-0">
      <SidebarHeader className="border-b border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip="Smart Greenhouse"
              onClick={() => navigate("dashboard")}
              className="gap-3 group-data-[collapsible=icon]:gap-0"
            >
              <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md bg-white group-data-[collapsible=icon]:size-8">
                <Image
                  src="/images/greenhouse-logo.png"
                  alt=""
                  aria-hidden="true"
                  width={36}
                  height={36}
                  className="size-full scale-125 object-contain"
                />
              </span>
              <span className="grid min-w-0 gap-0.5 text-left group-data-[collapsible=icon]:hidden">
                <strong className="truncate text-sm font-semibold leading-tight">
                  Smart Greenhouse
                </strong>
                <small className="truncate text-xs font-normal leading-tight text-sidebar-foreground/70">
                  {greenhouse.code}
                </small>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="px-3 pb-2 pt-1 group-data-[collapsible=icon]:hidden"><strong className="block text-sm font-medium">{greenhouse.name}</strong><small className="text-sidebar-foreground/70">{greenhouse.zones.filter((zone) => zone.status === "active").length} โซน · {online ? "ออนไลน์" : "ออฟไลน์"}</small></div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>การดำเนินงาน</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            {navigationItems.filter((item) => item.id !== "settings").map((item) => {
              const Icon = iconMap[item.icon as keyof typeof iconMap];
              return <SidebarMenuItem key={item.id}><SidebarMenuButton tooltip={item.label} isActive={activePage === item.id} onClick={() => navigate(item.id)}><Icon aria-hidden="true" /><span>{item.label}</span></SidebarMenuButton>{item.id === "alerts" && openAlerts ? <SidebarMenuBadge>{openAlerts}</SidebarMenuBadge> : null}</SidebarMenuItem>;
            })}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>ระบบ</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu><SidebarMenuItem><SidebarMenuButton tooltip="ตั้งค่า" isActive={activePage === "settings"} onClick={() => navigate("settings")}><Settings aria-hidden="true" /><span>ตั้งค่า</span></SidebarMenuButton></SidebarMenuItem></SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <AccountMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
