import { Logo } from "@/components/shared/logo";

export default function AdminLoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4 py-12">
      <div className="flex flex-col items-center gap-2">
        <Logo />
        <p className="text-sm font-medium text-slate-700">Staff portal</p>
      </div>
      {children}
    </div>
  );
}
