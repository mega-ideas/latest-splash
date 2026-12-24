'use client';

import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { toast } from 'sonner';

import { adminConsolePath } from '@/lib/admin-routing';

/** Sits on the teal rail and on the teal phone header. */
export default function AdminLogoutButton() {
  const router = useRouter();

  async function logout() {
    await fetch('/api/admin/logout', { method: 'POST' });
    toast.success('Staff session ended');
    router.replace(adminConsolePath('/login', window.location.hostname));
    router.refresh();
  }

  return (
    <button type="button" onClick={() => void logout()} className="jd-link min-h-11 shrink-0">
      <LogOut size={18} aria-hidden="true" />
      Log out
    </button>
  );
}
