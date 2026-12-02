import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  HiOutlinePlus,
  HiOutlinePencil,
  HiOutlineTrash,
  HiOutlineSearch,
  HiOutlineMail,
  HiOutlinePhone,
  HiOutlineCheckCircle,
  HiOutlineExclamationCircle,
  HiOutlineIdentification,
} from 'react-icons/hi';
import toast from 'react-hot-toast';
import { getDpcs, createDpc, updateDpc, deleteDpc } from '../api/dpcApi';
import { getFaculties } from '../api/facultyApi';
import ConfirmModal from '../components/common/ConfirmModal';
import Loader from '../components/common/Loader';

const DEPARTMENTS = ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'];

const normalizeDept = (dept) => {
  const up = String(dept || '').trim().toUpperCase();
  return up === 'MECH' ? 'ME' : up;
};

const emptyForm = {
  name: '',
  department: 'CSE',
  email: '',
  phone: '',
  designation: 'Department Placement Coordinator (DPC)',
  facultyId: '',
  isActive: true,
  notes: '',
};

const DpcPage = () => {
  const [dpcs, setDpcs] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [dpcRes, facRes] = await Promise.all([
        getDpcs(),
        getFaculties().catch(() => ({ data: [] })),
      ]);
      setDpcs(dpcRes.data || []);
      setFaculties(facRes.data || []);
    } catch {
      toast.error('Failed to load Department Placement Coordinators');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const deptCoverage = useMemo(() => {
    return DEPARTMENTS.map((dept) => {
      const activeList = dpcs.filter((d) => d.department === dept && d.isActive !== false && d.email);
      return {
        dept,
        count: activeList.length,
        hasActive: activeList.length > 0,
      };
    });
  }, [dpcs]);

  const filteredDpcs = useMemo(() => {
    return dpcs.filter((d) => {
      const matchDept = deptFilter === 'ALL' || d.department === deptFilter;
      const q = search.trim().toLowerCase();
      const matchSearch =
        !q ||
        d.name?.toLowerCase().includes(q) ||
        d.email?.toLowerCase().includes(q) ||
        d.department?.toLowerCase().includes(q) ||
        d.designation?.toLowerCase().includes(q);
      return matchDept && matchSearch;
    });
  }, [dpcs, deptFilter, search]);

  const openCreateModal = (defaultDept = 'CSE') => {
    setEditingId(null);
    setForm({
      ...emptyForm,
      department: DEPARTMENTS.includes(defaultDept) ? defaultDept : 'CSE',
    });
    setShowModal(true);
  };

  const openEditModal = (dpc) => {
    setEditingId(dpc._id);
    setForm({
      name: dpc.name || '',
      department: dpc.department || 'CSE',
      email: dpc.email || '',
      phone: dpc.phone || '',
      designation: dpc.designation || 'Department Placement Coordinator (DPC)',
      facultyId: dpc.facultyId?._id || dpc.facultyId || '',
      isActive: dpc.isActive !== false,
      notes: dpc.notes || '',
    });
    setShowModal(true);
  };

  const handleFacultyAutofill = (facId) => {
    if (!facId) {
      setForm((prev) => ({ ...prev, facultyId: '' }));
      return;
    }
    const fac = faculties.find((f) => String(f._id) === String(facId));
    if (!fac) return;
    const mappedDept = normalizeDept(fac.department);
    setForm((prev) => ({
      ...prev,
      facultyId: fac._id,
      name: fac.name || prev.name,
      department: DEPARTMENTS.includes(mappedDept) ? mappedDept : prev.department,
      email: fac.email || prev.email,
      phone: fac.phone || prev.phone,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) {
      toast.error('Name and Email are required');
      return;
    }
    try {
      setSaving(true);
      const payload = {
        ...form,
        facultyId: form.facultyId || null,
      };
      if (editingId) {
        await updateDpc(editingId, payload);
        toast.success(`Updated ${form.department} DPC details`);
      } else {
        await createDpc(payload);
        toast.success(`Added ${form.name} as ${form.department} DPC`);
      }
      setShowModal(false);
      fetchData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save DPC');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (dpc) => {
    try {
      await updateDpc(dpc._id, { isActive: !(dpc.isActive !== false) });
      toast.success(
        dpc.isActive !== false
          ? `${dpc.name} paused from drive email alerts`
          : `${dpc.name} activated for ${dpc.department} drive alerts`
      );
      fetchData();
    } catch {
      toast.error('Failed to update DPC status');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDpc(deleteTarget._id);
      toast.success('DPC removed');
      setDeleteTarget(null);
      fetchData();
    } catch {
      toast.error('Failed to remove DPC');
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap', marginBottom: '20px' }}>
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <HiOutlineIdentification style={{ color: '#0b1d37' }} /> Department Placement Coordinators (DPC)
          </h2>
          <p className="page-subtitle" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
            Maintain separate placement coordinators per department. Publishing a drive emails only the respective department&apos;s active DPC(s) and its students.
          </p>
        </div>

        <button className="btn btn-primary" onClick={() => openCreateModal(deptFilter !== 'ALL' ? deptFilter : 'CSE')}>
          <HiOutlinePlus /> Add Department DPC
        </button>
      </div>

      {/* Department Coverage Bar */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          padding: '14px 16px',
          marginBottom: '18px',
        }}
      >
        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '10px' }}>
          Department DPC Email Coverage ({deptCoverage.filter((c) => c.hasActive).length} / {DEPARTMENTS.length} Departments Configured)
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {deptCoverage.map((item) => (
            <button
              key={item.dept}
              type="button"
              onClick={() => {
                if (item.hasActive) {
                  setDeptFilter(deptFilter === item.dept ? 'ALL' : item.dept);
                } else {
                  openCreateModal(item.dept);
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                border: item.hasActive ? '1px solid #a7f3d0' : '1px dashed #fbbf24',
                background: item.hasActive ? '#ecfdf5' : '#fffbeb',
                color: item.hasActive ? '#065f46' : '#b45309',
              }}
              title={
                item.hasActive
                  ? `${item.count} active DPC(s) in ${item.dept} (click to filter)`
                  : `No DPC assigned for ${item.dept} yet (click to add)`
              }
            >
              {item.hasActive ? <HiOutlineCheckCircle /> : <HiOutlineExclamationCircle />}
              <span>{item.dept}</span>
              <span style={{ opacity: 0.85 }}>{item.hasActive ? `(${item.count})` : '+ Assign'}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '18px' }}>
        <div className="search-bar" style={{ minWidth: '280px', flex: '1 1 280px', maxWidth: '420px' }}>
          <HiOutlineSearch />
          <input
            type="text"
            placeholder="Search DPC by name, email, department..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {['ALL', ...DEPARTMENTS].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDeptFilter(d)}
              className={`btn btn-sm ${deptFilter === d ? 'btn-primary' : 'btn-secondary'}`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {/* DPC List */}
      {loading ? (
        <Loader text="Loading Department Placement Coordinators..." />
      ) : filteredDpcs.length === 0 ? (
        <div className="empty-state" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '48px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: '2.2rem', marginBottom: '10px' }}>📬</div>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: '6px' }}>
            {deptFilter === 'ALL' ? 'No Department DPCs Configured Yet' : `No DPC Configured for ${deptFilter}`}
          </h3>
          <p style={{ color: 'var(--text-muted)', maxWidth: '460px', margin: '0 auto 16px', fontSize: '0.86rem' }}>
            Assign a dedicated placement coordinator for each department. When a drive is published for specific departments, only those departments&apos; DPCs receive the coordinator notification email.
          </p>
          <button className="btn btn-primary" onClick={() => openCreateModal(deptFilter !== 'ALL' ? deptFilter : 'CSE')}>
            <HiOutlinePlus /> Add {deptFilter !== 'ALL' ? `${deptFilter} ` : ''}DPC
          </button>
        </div>
      ) : (
        <div className="table-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Coordinator Name</th>
                  <th>Email (Drive Alerts)</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDpcs.map((dpc) => {
                  const active = dpc.isActive !== false;
                  return (
                    <tr key={dpc._id}>
                      <td>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '4px 10px',
                            borderRadius: '6px',
                            fontWeight: 800,
                            fontSize: '0.76rem',
                            background: '#eff6ff',
                            color: '#1d4ed8',
                            border: '1px solid #bfdbfe',
                          }}
                        >
                          {dpc.department}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{dpc.name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          {dpc.designation || 'Department Placement Coordinator (DPC)'}
                          {dpc.facultyId?.name ? ` • Linked Faculty: ${dpc.facultyId.name}` : ''}
                        </div>
                      </td>
                      <td>
                        <a
                          href={`mailto:${dpc.email}`}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#0f172a', fontWeight: 600, textDecoration: 'none', fontSize: '0.84rem' }}
                        >
                          <HiOutlineMail style={{ color: '#2563eb' }} /> {dpc.email}
                        </a>
                      </td>
                      <td style={{ fontSize: '0.84rem', color: '#475569' }}>
                        {dpc.phone ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <HiOutlinePhone /> {dpc.phone}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(dpc)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '14px',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: active ? '1px solid #a7f3d0' : '1px solid #e2e8f0',
                            background: active ? '#ecfdf5' : '#f1f5f9',
                            color: active ? '#065f46' : '#64748b',
                          }}
                          title="Click to toggle active email notifications"
                        >
                          {active ? '✓ Active' : 'Paused'}
                        </button>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditModal(dpc)}
                            title="Edit DPC"
                          >
                            <HiOutlinePencil /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setDeleteTarget(dpc)}
                            style={{ color: '#dc2626' }}
                            title="Delete DPC"
                          >
                            <HiOutlineTrash />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit DPC Modal */}
      {showModal && (
        <div className="form-overlay" onClick={() => setShowModal(false)}>
          <div className="form-modal" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
            <div className="form-header">
              <h3 className="form-title">
                {editingId ? 'Edit Department DPC' : 'Add Department Placement Coordinator (DPC)'}
              </h3>
              <button className="form-close" onClick={() => setShowModal(false)}>
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="form-body">
                {faculties.length > 0 && (
                  <div className="form-group" style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                    <label className="form-label" style={{ fontSize: '0.78rem', color: '#475569' }}>
                      Optional: Auto-fill from Timetable Faculty
                    </label>
                    <select
                      className="form-select"
                      value={form.facultyId}
                      onChange={(e) => handleFacultyAutofill(e.target.value)}
                    >
                      <option value="">-- Enter New / Custom DPC Manually --</option>
                      {faculties.map((f) => (
                        <option key={f._id} value={f._id}>
                          {f.name} ({f.department}) {f.email ? `• ${f.email}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-row">
                  <div className="form-group" style={{ flex: 2 }}>
                    <label className="form-label">Coordinator Name *</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Mrs. S. Divya"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ flex: 1 }}>
                    <label className="form-label">Department *</label>
                    <select
                      className="form-select"
                      value={form.department}
                      onChange={(e) => setForm({ ...form, department: e.target.value })}
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">DPC Email Address * (Receives Drive Notifications)</label>
                  <input
                    type="email"
                    className="form-input"
                    placeholder="e.g. aids.dpc@nscet.ac.in"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    required
                  />
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Phone Number</label>
                    <input
                      type="tel"
                      className="form-input"
                      placeholder="10-digit number"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Role / Designation</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Department Placement Coordinator (DPC)"
                      value={form.designation}
                      onChange={(e) => setForm({ ...form, designation: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.86rem', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    />
                    Active — Receive automated placement drive emails for {form.department}
                  </label>
                </div>
              </div>

              <div className="form-footer">
                <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setShowModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editingId ? 'Update DPC' : 'Save DPC'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmModal
          title="Remove Department DPC"
          message={`Are you sure you want to remove ${deleteTarget.name} (${deleteTarget.department} DPC)?`}
          confirmText="Remove"
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
};

export default DpcPage;
