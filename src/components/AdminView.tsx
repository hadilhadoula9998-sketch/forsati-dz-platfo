import React, { useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatLocalDate, getWilayaLabel } from '../data/algeria';
import {
  adminModerateJob,
  adminModerateReview,
  adminModerateService,
  adminResolveReport,
  adminToggleUserSuspension,
  fetchAdminSnapshot,
} from '../lib/marketplaceService';
import type {
  AuditLogDoc,
  JobDoc,
  PublicUserDoc,
  ReportDoc,
  ReviewDoc,
  ServiceDoc,
} from '../types/marketplace';

export const AdminView: React.FC = () => {
  const { lang, user, isAdmin, refreshMarketplace } = useApp();
  const [tab, setTab] = useState<'users' | 'listings' | 'reports' | 'reviews' | 'audit'>('reports');
  const [loading, setLoading] = useState(false);

  const [users, setUsers] = useState<PublicUserDoc[]>([]);
  const [jobs, setJobs] = useState<JobDoc[]>([]);
  const [services, setServices] = useState<ServiceDoc[]>([]);
  const [reports, setReports] = useState<ReportDoc[]>([]);
  const [reviews, setReviews] = useState<ReviewDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);

  const loadSnapshot = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const snap = await fetchAdminSnapshot();
      setUsers(snap.users);
      setJobs(snap.jobs);
      setServices(snap.services);
      setReports(snap.reports);
      setReviews(snap.reviews);
      setAuditLogs(snap.auditLogs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSnapshot();
  }, [isAdmin]);

  if (!user || !isAdmin) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
        <h1 className="text-lg font-bold text-slate-900">
          {lang === 'ar' ? 'وصول محظور — للمسؤولين فقط' : 'Accès restreint aux administrateurs'}
        </h1>
        <p className="text-sm text-slate-600">
          {lang === 'ar'
            ? 'لا يملك حسابك صلاحيات الإدارة المعتمدة من الخادم.'
            : 'Votre compte ne dispose pas des privilèges d\'administration.'}
        </p>
      </div>
    );
  }

  const adminEmail = user.email || '';

  // Duplicate title detection helper
  const titleCounts = new Map<string, number>();
  jobs.forEach((j) => {
    const key = j.title.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-6 h-6 text-teal-600" />
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'مركز الإدارة والثقة والأمان' : 'Administration & Modération'}
            </h1>
            <p className="text-xs text-slate-500">{adminEmail}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadSnapshot}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {lang === 'ar' ? 'تحديث' : 'Actualiser'}
        </button>
      </div>

      {/* Platform Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-5 bg-white border border-slate-200 rounded-2xl divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-slate-200">
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{users.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'المستخدمون' : 'Utilisateurs'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{jobs.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'عروض العمل' : 'Offres d\'emploi'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{services.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'الخدمات' : 'Services'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-amber-700 tabular-nums">
            {reports.filter((r) => r.status === 'open').length}
          </div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'بلاغات مفتوحة' : 'Signalements ouverts'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{auditLogs.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'سجلات التدقيق' : 'Journaux d\'audit'}</div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl w-fit">
        {[
          { id: 'reports', label: lang === 'ar' ? 'البلاغات ومكافحة الاحتيال' : 'Signalements' },
          { id: 'listings', label: lang === 'ar' ? 'مراقبة الإعلانات' : 'Annonces' },
          { id: 'users', label: lang === 'ar' ? 'إدارة الحسابات' : 'Comptes' },
          { id: 'reviews', label: lang === 'ar' ? 'التقييمات' : 'Avis' },
          { id: 'audit', label: lang === 'ar' ? 'سجل التدقيق' : 'Audit' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'ar' ? 'بلاغات المستخدمين والأنشطة المشبوهة' : 'Signalements utilisateurs'}
          </h2>
          {reports.length === 0 ? (
            <p className="text-sm text-slate-500">{lang === 'ar' ? 'لا توجد بلاغات.' : 'Aucun signalement.'}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {reports.map((rep) => (
                <div key={rep.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs text-slate-500">
                      {rep.targetType} · {rep.targetId} · {rep.reason} · <strong className="text-slate-800">{rep.status}</strong>
                    </div>
                    <p className="text-sm text-slate-800">{rep.details}</p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    {(['investigating', 'resolved', 'dismissed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={async () => {
                          await adminResolveReport(user.uid, adminEmail, rep.id, st);
                          await loadSnapshot();
                        }}
                        className="px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold hover:bg-slate-50"
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'listings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'مراجعة عروض العمل' : 'Modération des emplois'}
            </h2>
            <div className="divide-y divide-slate-100">
              {jobs.map((j) => {
                const isDup = (titleCounts.get(j.title.trim().toLowerCase()) || 0) > 1;
                return (
                  <div key={j.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{j.title}</div>
                        <div className="text-xs text-slate-500">
                          {j.companyName} · {getWilayaLabel(j.wilayaCode, lang)} · {j.moderationStatus}
                          {isDup ? (lang === 'ar' ? ' · تكرار محتمل' : ' · Doublon potentiel') : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {(['active', 'flagged', 'removed'] as const).map((ms) => (
                        <button
                          key={ms}
                          type="button"
                          onClick={async () => {
                            await adminModerateJob(user.uid, adminEmail, j.id, ms, `Admin set job to ${ms}`);
                            await loadSnapshot();
                            await refreshMarketplace();
                          }}
                          className="px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold hover:bg-slate-50"
                        >
                          {ms}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'مراجعة الخدمات' : 'Modération des services'}
            </h2>
            <div className="divide-y divide-slate-100">
              {services.map((s) => (
                <div key={s.id} className="py-3 space-y-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{s.title}</div>
                    <div className="text-xs text-slate-500">
                      {s.providerName} · {getWilayaLabel(s.wilayaCode, lang)} · {s.moderationStatus}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {(['active', 'flagged', 'removed'] as const).map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={async () => {
                          await adminModerateService(user.uid, adminEmail, s.id, ms, `Admin set service to ${ms}`);
                          await loadSnapshot();
                          await refreshMarketplace();
                        }}
                        className="px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold hover:bg-slate-50"
                      >
                        {ms}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'ar' ? 'المستخدمون وحالة الحساب' : 'Gestion des utilisateurs'}
          </h2>
          <div className="divide-y divide-slate-100">
            {users.map((u) => (
              <div key={u.uid} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-900">{u.displayName}</div>
                  <div className="text-xs text-slate-500">
                    {getWilayaLabel(u.wilayaCode, lang)} · {u.capabilities.join(', ')} ·{' '}
                    <strong className={u.accountStatus === 'suspended' ? 'text-rose-700' : 'text-teal-700'}>
                      {u.accountStatus}
                    </strong>
                  </div>
                </div>
                {u.uid !== user.uid && (
                  <button
                    type="button"
                    onClick={async () => {
                      const next = u.accountStatus === 'active' ? 'suspended' : 'active';
                      await adminToggleUserSuspension(user.uid, adminEmail, u.uid, next, `Status changed to ${next}`);
                      await loadSnapshot();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold hover:bg-slate-50"
                  >
                    {u.accountStatus === 'active'
                      ? (lang === 'ar' ? 'تعليق الحساب' : 'Suspendre')
                      : (lang === 'ar' ? 'إعادة التفعيل' : 'Réactiver')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'reviews' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'ar' ? 'مراقبة التقييمات' : 'Modération des avis'}
          </h2>
          {reviews.length === 0 ? (
            <p className="text-sm text-slate-500">{lang === 'ar' ? 'لا توجد تقييمات.' : 'Aucun avis.'}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {reviews.map((rev) => (
                <div key={rev.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {rev.authorName} · {rev.rating}/5 · {rev.moderationStatus}
                    </div>
                    <p className="text-xs text-slate-600">{rev.comment}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await adminModerateReview(
                        user.uid,
                        adminEmail,
                        rev.id,
                        rev.moderationStatus === 'visible' ? 'hidden' : 'visible'
                      );
                      await loadSnapshot();
                    }}
                    className="px-3 py-1.5 rounded border border-slate-200 text-xs font-semibold"
                  >
                    {rev.moderationStatus === 'visible'
                      ? (lang === 'ar' ? 'إخفاء' : 'Masquer')
                      : (lang === 'ar' ? 'إظهار' : 'Afficher')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'ar' ? 'سجل التدقيق الإداري غير القابل للتعديل' : 'Journal d\'audit immuable'}
          </h2>
          <div className="divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-2.5 text-xs flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">{log.action}</span> · {log.targetType}/{log.targetId} —{' '}
                  <span className="text-slate-600">{log.reason}</span>
                </div>
                <span className="text-slate-400">
                  {log.adminEmail} · {formatLocalDate(log.createdAt?.toDate ? log.createdAt.toDate() : null, lang)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
