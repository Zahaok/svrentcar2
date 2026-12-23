import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Role } from '../types';
import { PublicUser as User } from '../utils/api';
import { DEFAULT_SETTINGS, DriverRates, getDriverRates, subscribeDriverRates } from '../utils/settings';
import { Users, Plus, Edit2, Trash2, KeyRound, ShieldAlert, Percent, X, CheckCircle2 } from 'lucide-react';

const roleLabels: Record<Role, string> = { admin: 'Администратор', manager: 'Руководитель', driver: 'Водитель' };
const roleColors: Record<Role, string> = {
  admin: 'bg-purple-100 text-purple-800',
  manager: 'bg-blue-100 text-blue-800',
  driver: 'bg-gray-100 text-gray-700'
};

// Ключи индивидуальных настроек заработка водителя
type RateKey = keyof DriverRates;
const RATE_FIELDS: { key: RateKey; title: string; def: number; unit: '%' | '₽'; min: number }[] = [
  { key: 'wheelySharePct', title: 'Доля по Wheely', def: DEFAULT_SETTINGS.wheelySharePct, unit: '%', min: 1 },
  { key: 'yandexSharePct', title: 'Доля по Яндекс (не участвует: весь доход переводится руководителю)', def: DEFAULT_SETTINGS.yandexSharePct, unit: '%', min: 1 },
  { key: 'ownRentSharePct', title: 'Доля личной аренды', def: DEFAULT_SETTINGS.ownRentSharePct, unit: '%', min: 1 },
  // Четвёртое поле — индивидуальная стоимость часа почасовой аренды (рубли, а не проценты)
  { key: 'hourlyRentRateRub', title: 'Почасовая аренда (часы)', def: DEFAULT_SETTINGS.hourlyRentRateRub, unit: '₽', min: 0 },
];

export default function UsersPage() {
  const { usersList, adminCreateUser, adminUpdateUser, adminDeleteUser, adminResetUserPassword, adminSaveDriverRates, user: currentUser } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('driver');
  const [password, setPassword] = useState('');
  // Индивидуальные проценты водителя ('' = использовать глобальную настройку)
  // Пустое поле = использовать глобальную настройку
  const emptyRates = (): Record<RateKey, string> => ({ wheelySharePct: '', yandexSharePct: '', ownRentSharePct: '', hourlyRentRateRub: '' });
  const [rates, setRates] = useState<Record<RateKey, string>>(emptyRates());
  // Реактивность: показываем актуальные значения после сохранения
  const [, setRatesTick] = useState(0);
  useEffect(() => subscribeDriverRates(() => setRatesTick(t => t + 1)), []);

  if (currentUser?.role !== 'admin') {
    return (
      <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-12 text-center">
        <ShieldAlert className="w-12 h-12 mx-auto mb-4 text-red-500" />
        <h2 className="text-xl font-bold text-gray-900 mb-2">Доступ запрещён</h2>
        <p className="text-gray-600">Управление пользователями доступно только администратору.</p>
      </div>
    );
  }

  const users = usersList;

  const resetForm = () => {
    setShowForm(false);
    setEditingUser(null);
    setUsername(''); setEmail(''); setPassword(''); setRole('driver');
    setRates(emptyRates());
    setError('');
  };

  const openEdit = (u: User) => {
    setEditingUser(u);
    setUsername(u.username); setEmail(u.email); setRole(u.role); setPassword('');
    const r = u.rates ?? getDriverRates(u.id) ?? {};
    setRates({
      wheelySharePct: r.wheelySharePct != null ? String(r.wheelySharePct) : '',
      yandexSharePct: r.yandexSharePct != null ? String(r.yandexSharePct) : '',
      ownRentSharePct: r.ownRentSharePct != null ? String(r.ownRentSharePct) : '',
      hourlyRentRateRub: r.hourlyRentRateRub != null ? String(r.hourlyRentRateRub) : '',
    });
    setShowForm(true);
    setError(''); setInfo('');
  };

  const ratesPayload = (): { values: Record<RateKey, number | null> | null; error?: string } => {
    const out: Record<RateKey, number | null> = { wheelySharePct: null, yandexSharePct: null, ownRentSharePct: null, hourlyRentRateRub: null };
    let any = false;
    for (const f of RATE_FIELDS) {
      const raw = rates[f.key].trim().replace(',', '.');
      if (raw === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) return { values: null, error: `Значение «${f.title}» должно быть числом` };
      if (n < f.min || n > (f.unit === '%' ? 99 : 1_000_000)) {
        return { values: null, error: `«${f.title}» должно быть от ${f.min} до ${f.unit === '%' ? 99 : '1 000 000'} ${f.unit}` };
      }
      out[f.key] = n; any = true;
    }
    // null — снять индивидуальные проценты (вернуться к глобальным)
    return { values: any ? out : null };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setInfo('');
    let payload: Record<RateKey, number | null> | null = null;
    if (role === 'driver') {
      const rp = ratesPayload();
      if (rp.error) { setError(rp.error); return; }
      payload = rp.values;
    }

    let res;
    if (editingUser) {
      res = await adminUpdateUser(editingUser.id, { username, email, role });
      if (!res.success) { setError(res.error || 'Ошибка'); return; }
      // Проценты сохраняем, если водитель (по новой или старой роли):
      // - новая роль driver — записываем payload (null = сброс к глобальным);
      // - была driver, стала не driver — бэкенд запрещает rates не-водителям,
      //   но старые значения нужно снять, иначе они останутся в БД и локальном кэше.
      if (role === 'driver') {
        const rr = await adminSaveDriverRates(editingUser.id, payload);
        if (!rr.success) { setError(rr.error || 'Не удалось сохранить проценты'); return; }
      } else if (editingUser.role === 'driver') {
        const rr = await adminSaveDriverRates(editingUser.id, null);
        if (!rr.success) { setError(rr.error || 'Не удалось снять индивидуальные проценты'); return; }
      }
    } else {
      res = await adminCreateUser(username, email, role, password);
      // id созданного пользователя берём из обновлённого списка (по email)
      if (res.success && role === 'driver' && payload) {
        const created = usersList.find(u => u.email.toLowerCase() === email.toLowerCase());
        if (created) await adminSaveDriverRates(created.id, payload);
      }
    }
    if (res.success) {
      resetForm();
      if (!editingUser && password) setInfo(`Пользователь создан. Передайте ему пароль: ${password}`);
      else setInfo('Изменения сохранены');
      setTimeout(() => setInfo(''), 4000);
    } else setError(res.error || 'Ошибка');
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Удалить пользователя и все его отчёты?')) return;
    const res = await adminDeleteUser(id);
    if (!res.success) setError(res.error || 'Не удалось удалить пользователя');
  };

  const handleResetPassword = async (u: User) => {
    if (!confirm(`Сбросить пароль пользователя «${u.username}»? Ему будет отправлено письмо со ссылкой для установки нового пароля.`)) return;
    const res = await adminResetUserPassword(u.id);
    if (res.success) alert(res.message || 'Ссылка для смены пароля отправлена на почту пользователя.');
    else alert(res.error || 'Не удалось отправить ссылку');
  };

  const ratesSummary = (u: User): string => {
    const r = u.rates ?? getDriverRates(u.id);
    if (!r) return 'Глобальные настройки';
    const parts = RATE_FIELDS
      .filter(f => (r as any)[f.key] != null)
      .map(f => `${f.title}: ${(r as any)[f.key]}${f.unit}`);
    return parts.length ? parts.join(' · ') : 'Глобальные настройки';
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Users className="w-6 h-6" /> Пользователи
        </h1>
        {!showForm && (
          <button onClick={() => { resetForm(); setShowForm(true); }}
            className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-medium rounded-lg transition-all">
            <Plus className="w-4 h-4" /> Добавить пользователя
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm">{error}</div>
      )}
      {info && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {info}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white shadow-sm border border-gray-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900">{editingUser ? 'Редактировать пользователя' : 'Новый пользователь'}</h2>
            <button type="button" onClick={resetForm} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg hover:bg-gray-100" title="Закрыть">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-gray-600 text-sm mb-1 block">Имя пользователя *</label>
              <input type="text" value={username} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)} required
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div>
              <label className="text-gray-600 text-sm mb-1 block">Email *</label>
              <input type="email" value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div>
              <label className="text-gray-600 text-sm mb-1 block">Роль *</label>
              <select value={role} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setRole(e.target.value as Role)}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400">
                <option value="driver">Водитель</option>
                <option value="manager">Руководитель</option>
                <option value="admin">Администратор</option>
              </select>
            </div>
            {!editingUser && (
              <div>
                <label className="text-gray-600 text-sm mb-1 block">Пароль * (мин. 8 символов, буквы и цифры)</label>
                <input type="text" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} required minLength={8}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
              </div>
            )}
          </div>

          {role === 'driver' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Percent className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-semibold text-gray-900">Проценты заработка водителя</h3>
              </div>
              <p className="text-xs text-gray-600 -mt-1">
                Пустое поле = используется глобальная настройка из «Настроек расчётов»
                (сейчас: Wheely {DEFAULT_SETTINGS.wheelySharePct}% · Яндекс {DEFAULT_SETTINGS.yandexSharePct}% · аренда {DEFAULT_SETTINGS.ownRentSharePct}% · почасовая аренда {DEFAULT_SETTINGS.hourlyRentRateRub} ₽/ч).
                Все суммы в отчётах этого водителя будут считаться по указанным здесь значениям.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {RATE_FIELDS.map(f => (
                  <div key={f.key}>
                    <label className="text-gray-600 text-xs mb-1 block">{f.title} ({f.unit})</label>
                    <input type="number" min={f.min} max={f.unit === '%' ? 99 : 1_000_000} step={f.unit === '%' ? 0.5 : 50}
                      placeholder={`Глобально: ${f.def}${f.unit}`}
                      value={rates[f.key]}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRates(prev => ({ ...prev, [f.key]: e.target.value }))}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-3">
            <button type="submit" className="px-6 py-2 bg-amber-500 hover:bg-amber-600 text-white font-medium rounded-lg transition-all">
              {editingUser ? 'Сохранить' : 'Создать'}
            </button>
            <button type="button" onClick={resetForm} className="px-6 py-2 bg-gray-100 hover:bg-gray-200 text-gray-900 rounded-lg transition-all">
              Отмена
            </button>
          </div>
        </form>
      )}

      <div className="bg-white shadow-sm border border-gray-200 rounded-xl overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Пользователь</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Роль</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Проценты заработка</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {users.map(u => (
              <tr key={u.id} className="hover:bg-gray-50">
                <td className="px-6 py-4">
                  <p className="text-gray-900 font-medium">{u.username}</p>
                  <p className="text-gray-600 text-sm">{u.email}</p>
                </td>
                <td className="px-6 py-4">
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${roleColors[u.role]}`}>{roleLabels[u.role]}</span>
                </td>
                <td className="px-6 py-4">
                  {u.role === 'driver' ? (
                    <span className="text-xs text-gray-600">{ratesSummary(u)}</span>
                  ) : (
                    <span className="text-xs text-gray-400">—</span>
                  )}
                </td>
                <td className="px-6 py-4 text-right space-x-1 whitespace-nowrap">
                  <button onClick={() => handleResetPassword(u)} title="Сбросить пароль (письмо со ссылкой)"
                    className="p-2 text-violet-600 hover:bg-violet-50 rounded-lg transition-all"><KeyRound className="w-4 h-4" /></button>
                  <button onClick={() => openEdit(u)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-all" title="Редактировать">
                    <Edit2 className="w-4 h-4" />
                  </button>
                  {u.id !== currentUser?.id && (
                    <button onClick={() => handleDelete(u.id)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-all" title="Удалить">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
