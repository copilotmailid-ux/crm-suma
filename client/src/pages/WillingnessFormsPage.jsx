import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  HiOutlineDocumentDownload,
  HiOutlineTable,
  HiOutlineSearch,
  HiOutlineUserGroup,
  HiOutlineCheckCircle,
  HiOutlineXCircle,
  HiOutlineClock,
  HiOutlineDocumentText,
  HiOutlineFilter,
  HiOutlineRefresh,
} from 'react-icons/hi';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import toast from 'react-hot-toast';
import { getDrives, getDriveWillingness } from '../api/driveApi';
import { getBatches } from '../api/studentApi';
import { getBatchLabel } from '../utils/batchUtils';
import Loader from '../components/common/Loader';

const formatWillingnessLabel = (status) => {
  if (status === 'willing') return 'Willing';
  if (status === 'not_willing') return 'Not Willing';
  return 'Pending';
};

const sanitizeFilePart = (val) =>
  String(val || 'All')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Report';

const PAGE_SIZE = 25;

const WillingnessFormsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialDriveId = searchParams.get('driveId') || '';

  const [drives, setDrives] = useState([]);
  const [batches, setBatches] = useState([]);
  const [selectedDriveId, setSelectedDriveId] = useState(initialDriveId);
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedBatch, setSelectedBatch] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [eligibleOnly, setEligibleOnly] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [loadingDrives, setLoadingDrives] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [report, setReport] = useState(null);

  useEffect(() => {
    const loadInitial = async () => {
      setLoadingDrives(true);
      try {
        const [drivesRes, batchesRes] = await Promise.all([
          getDrives(),
          getBatches().catch(() => ({ data: [] })),
        ]);
        const drivesList = drivesRes.data || [];
        setDrives(drivesList);
        const batchList = (batchesRes.data || []).sort().reverse();
        setBatches(batchList);

        if (drivesList.length > 0) {
          const matched = initialDriveId && drivesList.find((d) => d._id === initialDriveId);
          if (matched) {
            setSelectedDriveId(matched._id);
          } else {
            const preferred =
              drivesList.find((d) => d.status === 'Upcoming' || d.status === 'Ongoing') ||
              drivesList[0];
            setSelectedDriveId(preferred._id);
          }
        }
      } catch {
        toast.error('Failed to load placement drives');
      } finally {
        setLoadingDrives(false);
      }
    };
    loadInitial();
  }, [initialDriveId]);

  const fetchWillingnessReport = useCallback(async () => {
    if (!selectedDriveId) return;
    setLoadingReport(true);
    try {
      const res = await getDriveWillingness(selectedDriveId, {
        department: selectedDept,
        batch: selectedBatch,
        status: selectedStatus,
        eligibleOnly: eligibleOnly ? 'true' : 'false',
        search,
      });
      setReport(res.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load willingness data');
    } finally {
      setLoadingReport(false);
    }
  }, [selectedDriveId, selectedDept, selectedBatch, selectedStatus, eligibleOnly, search]);

  useEffect(() => {
    fetchWillingnessReport();
  }, [fetchWillingnessReport]);

  useEffect(() => {
    setPage(1);
  }, [selectedDriveId, selectedDept, selectedBatch, selectedStatus, eligibleOnly, search]);

  const handleDriveChange = (newDriveId) => {
    setSelectedDriveId(newDriveId);
    setSelectedDept('ALL');
    if (newDriveId) {
      setSearchParams({ driveId: newDriveId });
    } else {
      setSearchParams({});
    }
  };

  // Build full department-scoped data on demand when downloading a specific department from summary
  const fetchRecordsForExport = async (deptOverride = null) => {
    const targetDept = deptOverride || selectedDept;
    const res = await getDriveWillingness(selectedDriveId, {
      department: targetDept,
      batch: selectedBatch,
      status: selectedStatus,
      eligibleOnly: eligibleOnly ? 'true' : 'false',
      search,
    });
    return res.data;
  };

  // Download Department-wise Excel (.xlsx)
  const handleDownloadExcel = async (deptOverride = null) => {
    if (!selectedDriveId) {
      toast.error('Please select a placement drive first');
      return;
    }

    try {
      const exportData = deptOverride && deptOverride === selectedDept && report
        ? report
        : await fetchRecordsForExport(deptOverride);

      const { drive, deptSummary = [], records = [] } = exportData || {};
      if (!records || records.length === 0) {
        toast.error('No willingness records found for the selected filters');
        return;
      }

      const targetDept = deptOverride || selectedDept;
      const wb = XLSX.utils.book_new();

      const mapRow = (r, idx) => ({
        'S.No': idx + 1,
        'Roll Number': r.rollNumber,
        'Student Name': r.name,
        Department: r.department,
        Batch: r.batch,
        CGPA: r.cgpa || 0,
        'Standing Arrears': r.currentArrears || 0,
        '10th %': r.tenthPercentage || 0,
        '12th %': r.twelfthPercentage || 0,
        Eligibility: r.isEligible ? 'Eligible' : 'Not Eligible',
        'Willingness Status': formatWillingnessLabel(r.willingnessStatus),
        'Preferred Role': r.preferredRole || '-',
        'Reason / Remarks': r.reason || '-',
        'Phone': r.phone || '-',
        'Email': r.email || '-',
        'Submitted Date': r.submittedAt
          ? new Date(r.submittedAt).toLocaleDateString('en-IN')
          : '-',
      });

      const autoFitCols = (rows) => {
        if (!rows || rows.length === 0) return [];
        const keys = Object.keys(rows[0]);
        return keys.map((k) => ({
          wch: Math.min(
            38,
            Math.max(k.length, ...rows.map((row) => String(row[k] ?? '').length)) + 3
          ),
        }));
      };

      if (targetDept === 'ALL') {
        // Sheet 1: Department-wise Summary
        const summaryRows = deptSummary.map((d) => ({
          Department: d.department,
          'Total Students': d.totalStudents,
          'Eligible Students': d.eligibleCount,
          Willing: d.willingCount,
          'Not Willing': d.notWillingCount,
          Pending: d.pendingCount,
          'Response Rate (%)': `${d.responseRate}%`,
        }));
        const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
        wsSummary['!cols'] = autoFitCols(summaryRows);
        XLSX.utils.book_append_sheet(wb, wsSummary, 'Dept_Summary');

        // Separate worksheet per department
        const byDept = new Map();
        records.forEach((r) => {
          if (!byDept.has(r.department)) byDept.set(r.department, []);
          byDept.get(r.department).push(r);
        });

        Array.from(byDept.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .forEach(([deptName, deptRecords]) => {
            const deptRows = deptRecords.map(mapRow);
            const wsDept = XLSX.utils.json_to_sheet(deptRows);
            wsDept['!cols'] = autoFitCols(deptRows);
            XLSX.utils.book_append_sheet(wb, wsDept, deptName.slice(0, 31));
          });
      } else {
        const deptRows = records.map(mapRow);
        const wsDept = XLSX.utils.json_to_sheet(deptRows);
        wsDept['!cols'] = autoFitCols(deptRows);
        XLSX.utils.book_append_sheet(wb, wsDept, `${targetDept}_Willingness`.slice(0, 31));
      }

      const compPart = sanitizeFilePart(drive?.companyName);
      const deptPart = targetDept === 'ALL' ? 'All_Departments' : sanitizeFilePart(targetDept);
      const batchPart = selectedBatch === 'ALL' ? '' : `_${sanitizeFilePart(selectedBatch)}`;
      const filename = `NSCET_Willingness_${compPart}_${deptPart}${batchPart}.xlsx`;

      XLSX.writeFile(wb, filename);
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to generate Excel willingness sheet');
    }
  };

  // Download Official NSCET Department-wise Willingness Form PDF
  const handleDownloadPDF = async (deptOverride = null) => {
    if (!selectedDriveId) {
      toast.error('Please select a placement drive first');
      return;
    }

    try {
      const exportData = deptOverride && deptOverride === selectedDept && report
        ? report
        : await fetchRecordsForExport(deptOverride);

      const { drive, deptSummary = [], records = [] } = exportData || {};
      if (!records || records.length === 0) {
        toast.error('No willingness records found for the selected filters');
        return;
      }

      const targetDept = deptOverride || selectedDept;
      const doc = new jsPDF('l', 'mm', 'a4');
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const driveDateStr = drive?.driveDate
        ? new Date(drive.driveDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        : 'TBA';

      const drawCollegeHeader = (subHeading) => {
        doc.setFontSize(14);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(11, 29, 55);
        doc.text('NADAR SARASWATHI COLLEGE OF ENGINEERING AND TECHNOLOGY', 14, 15);

        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text('Theni, Tamil Nadu  |  Training & Placement Cell', 14, 21);

        doc.setFontSize(11.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(180, 125, 24);
        doc.text(subHeading, 14, 28);

        doc.setDrawColor(197, 158, 81);
        doc.setLineWidth(0.6);
        doc.line(14, 31, pageWidth - 14, 31);
      };

      const drawDriveMetaBar = (deptLabel, deptRecords) => {
        const wCount = deptRecords.filter((r) => r.willingnessStatus === 'willing').length;
        const nwCount = deptRecords.filter((r) => r.willingnessStatus === 'not_willing').length;
        const pCount = deptRecords.filter((r) => r.willingnessStatus === 'pending').length;
        const elCount = deptRecords.filter((r) => r.isEligible).length;

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        doc.text(
          `Company: ${drive?.companyName || '-'}   |   Role: ${drive?.role || '-'}   |   Package: ${drive?.package || 0} LPA   |   Drive Date: ${driveDateStr}`,
          14,
          36.5
        );
        doc.text(
          `Department: ${deptLabel}   |   Batch: ${selectedBatch === 'ALL' ? 'All Batches' : selectedBatch}   |   Min CGPA: ${drive?.minCgpa || 'Any'}   |   Max Arrears: ${drive?.maxCurrentArrears ?? 0}`,
          14,
          41.5
        );
        doc.setFont('helvetica', 'bold');
        doc.text(
          `Total: ${deptRecords.length}   |   Eligible: ${elCount}   |   Willing: ${wCount}   |   Not Willing: ${nwCount}   |   Pending: ${pCount}   |   Generated: ${new Date().toLocaleDateString('en-IN')}`,
          14,
          46.5
        );
      };

      const renderDepartmentSection = (deptName, deptRecords, isFirstPage) => {
        if (!isFirstPage) {
          doc.addPage();
        }
        drawCollegeHeader(`PLACEMENT DRIVE WILLINGNESS FORM — DEPARTMENT OF ${deptName}`);
        drawDriveMetaBar(deptName, deptRecords);

        const bodyRows = deptRecords.map((r, idx) => [
          idx + 1,
          r.rollNumber,
          r.name,
          r.batch,
          r.cgpa ? Number(r.cgpa).toFixed(2) : '0.00',
          r.currentArrears ?? 0,
          r.isEligible ? 'Eligible' : 'Ineligible',
          formatWillingnessLabel(r.willingnessStatus),
          r.willingnessStatus === 'not_willing'
            ? r.reason || '-'
            : r.preferredRole || r.reason || '-',
          r.phone || '-',
          '',
        ]);

        autoTable(doc, {
          startY: 50,
          head: [[
            'S.No',
            'Roll No',
            'Student Name',
            'Batch',
            'CGPA',
            'Arr',
            'Eligibility',
            'Willingness',
            'Reason / Role / Remarks',
            'Phone',
            'Signature',
          ]],
          body: bodyRows,
          theme: 'grid',
          styles: {
            fontSize: 7.5,
            cellPadding: 2.3,
            textColor: [15, 23, 42],
            lineColor: [203, 213, 225],
            lineWidth: 0.2,
          },
          headStyles: {
            fillColor: [11, 29, 55],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 7.5,
          },
          alternateRowStyles: {
            fillColor: [248, 250, 252],
          },
          columnStyles: {
            0: { cellWidth: 11, halign: 'center' },
            1: { cellWidth: 24, fontStyle: 'bold' },
            2: { cellWidth: 38 },
            3: { cellWidth: 22, halign: 'center' },
            4: { cellWidth: 14, halign: 'center' },
            5: { cellWidth: 11, halign: 'center' },
            6: { cellWidth: 19, halign: 'center' },
            7: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
            8: { cellWidth: 52 },
            9: { cellWidth: 24, halign: 'center' },
            10: { cellWidth: 32 },
          },
          didParseCell: (hookData) => {
            if (hookData.section === 'body' && hookData.column.index === 7) {
              const val = hookData.cell.raw;
              if (val === 'Willing') {
                hookData.cell.styles.textColor = [5, 150, 105];
              } else if (val === 'Not Willing') {
                hookData.cell.styles.textColor = [220, 38, 38];
              } else {
                hookData.cell.styles.textColor = [180, 83, 9];
              }
            }
            if (hookData.section === 'body' && hookData.column.index === 6) {
              const val = hookData.cell.raw;
              hookData.cell.styles.textColor = val === 'Eligible' ? [5, 150, 105] : [185, 28, 28];
            }
          },
          margin: { left: 14, right: 14, bottom: 18 },
        });

        // Signature Block
        let finalY = (doc.lastAutoTable?.finalY || 120) + 14;
        if (finalY > pageHeight - 20) {
          doc.addPage();
          finalY = 30;
        }
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text('___________________________', 14, finalY);
        doc.text('Department Placement Coordinator', 14, finalY + 5);

        doc.text('___________________________', pageWidth / 2 - 28, finalY);
        doc.text(`HOD - ${deptName}`, pageWidth / 2 - 14, finalY + 5);

        doc.text('___________________________', pageWidth - 65, finalY);
        doc.text('Training & Placement Officer', pageWidth - 62, finalY + 5);
      };

      if (targetDept === 'ALL') {
        // Page 1: Overall Department-wise Summary
        drawCollegeHeader(`DEPARTMENT-WISE WILLINGNESS SUMMARY — ${drive?.companyName || ''}`);
        drawDriveMetaBar('All Eligible Departments', records);

        const summaryRows = deptSummary.map((d, idx) => [
          idx + 1,
          d.department,
          d.totalStudents,
          d.eligibleCount,
          d.willingCount,
          d.notWillingCount,
          d.pendingCount,
          `${d.responseRate}%`,
        ]);

        autoTable(doc, {
          startY: 52,
          head: [[
            'S.No',
            'Department',
            'Total Students',
            'Eligible',
            'Willing',
            'Not Willing',
            'Pending',
            'Response %',
          ]],
          body: summaryRows,
          theme: 'grid',
          styles: { fontSize: 9, cellPadding: 3.5 },
          headStyles: { fillColor: [11, 29, 55], textColor: 255, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          margin: { left: 14, right: 14 },
        });

        // Following pages: one section per department
        const byDept = new Map();
        records.forEach((r) => {
          if (!byDept.has(r.department)) byDept.set(r.department, []);
          byDept.get(r.department).push(r);
        });

        Array.from(byDept.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .forEach(([deptName, deptRecords]) => {
            renderDepartmentSection(deptName, deptRecords, false);
          });
      } else {
        renderDepartmentSection(targetDept, records, true);
      }

      const compPart = sanitizeFilePart(drive?.companyName);
      const deptPart = targetDept === 'ALL' ? 'Department_Wise' : sanitizeFilePart(targetDept);
      const batchPart = selectedBatch === 'ALL' ? '' : `_${sanitizeFilePart(selectedBatch)}`;
      const filename = `NSCET_Willingness_Form_${compPart}_${deptPart}${batchPart}.pdf`;

      doc.save(filename);
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to generate PDF willingness form');
    }
  };

  const deptOptions = useMemo(() => {
    const driveDepts = report?.drive?.eligibleDepartments || [];
    const summaryDepts = (report?.deptSummary || []).map((d) => d.department);
    return Array.from(new Set([...driveDepts, ...summaryDepts])).sort();
  }, [report]);

  const records = report?.records || [];
  const totalPages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const paginatedRecords = records.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const stats = report?.stats || {
    totalStudents: 0,
    eligibleCount: 0,
    willingCount: 0,
    notWillingCount: 0,
    pendingCount: 0,
  };

  if (loadingDrives) return <Loader />;

  return (
    <>
      <div className="page-header">
        <div>
          <h2 className="page-header-title">Department-wise Drive Willingness Forms</h2>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Review student willingness responses per drive and download official department-wise willingness forms
          </p>
        </div>
        <div className="page-header-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => fetchWillingnessReport()}
            disabled={loadingReport || !selectedDriveId}
            title="Refresh willingness responses"
          >
            <HiOutlineRefresh /> Refresh
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => handleDownloadExcel()}
            disabled={!selectedDriveId || records.length === 0}
            id="download-willingness-excel"
          >
            <HiOutlineTable /> Download Excel ({selectedDept === 'ALL' ? 'Dept-wise' : selectedDept})
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => handleDownloadPDF()}
            disabled={!selectedDriveId || records.length === 0}
            id="download-willingness-pdf"
          >
            <HiOutlineDocumentDownload /> Download PDF Form ({selectedDept === 'ALL' ? 'Dept-wise' : selectedDept})
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="table-toolbar" style={{ marginBottom: '20px' }}>
        <div className="toolbar-left" style={{ width: '100%' }}>
          <select
            className="filter-select"
            value={selectedDriveId}
            onChange={(e) => handleDriveChange(e.target.value)}
            style={{ minWidth: '260px', fontWeight: 600 }}
            id="select-willingness-drive"
          >
            {drives.length === 0 ? (
              <option value="">No placement drives available</option>
            ) : (
              drives.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.companyName} — {d.role} ({d.status || 'Upcoming'})
                </option>
              ))
            )}
          </select>

          <select
            className="filter-select"
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
            id="select-willingness-dept"
          >
            <option value="ALL">All Departments (Dept-wise)</option>
            {deptOptions.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={selectedBatch}
            onChange={(e) => setSelectedBatch(e.target.value)}
            id="select-willingness-batch"
          >
            <option value="ALL">All Batches</option>
            {batches.map((b) => (
              <option key={b} value={b}>
                {getBatchLabel(b)}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            id="select-willingness-status"
          >
            <option value="ALL">All Willingness Status</option>
            <option value="willing">✓ Willing</option>
            <option value="not_willing">✕ Not Willing</option>
            <option value="pending">⏳ Pending Response</option>
          </select>

          <div className="search-box" style={{ minWidth: '220px' }}>
            <HiOutlineSearch className="search-icon" />
            <input
              type="text"
              placeholder="Search student, roll no, reason..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              id="search-willingness-students"
            />
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.82rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              background: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 12px',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={eligibleOnly}
              onChange={(e) => setEligibleOnly(e.target.checked)}
            />
            Eligible Only
          </label>
        </div>
      </div>

      {loadingReport ? (
        <Loader />
      ) : !report ? (
        <div className="empty-state">
          <div className="empty-icon"><HiOutlineDocumentText /></div>
          <p className="empty-title">No placement drive selected</p>
          <p className="empty-text">Create or select a placement drive to view willingness forms.</p>
        </div>
      ) : (
        <>
          {/* Summary Stats */}
          <div className="dashboard-stats" style={{ marginBottom: '22px' }}>
            <div className="stat-card purple">
              <div className="stat-icon purple"><HiOutlineUserGroup /></div>
              <div className="stat-info">
                <span className="stat-label">Students in Scope</span>
                <span className="stat-value">{stats.totalStudents}</span>
              </div>
            </div>

            <div className="stat-card blue">
              <div className="stat-icon blue"><HiOutlineFilter /></div>
              <div className="stat-info">
                <span className="stat-label">Eligible for Drive</span>
                <span className="stat-value">{stats.eligibleCount}</span>
              </div>
            </div>

            <div className="stat-card green">
              <div className="stat-icon green"><HiOutlineCheckCircle /></div>
              <div className="stat-info">
                <span className="stat-label">Willing</span>
                <span className="stat-value">{stats.willingCount}</span>
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: '4px solid #ef4444' }}>
              <div className="stat-icon" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#dc2626' }}>
                <HiOutlineXCircle />
              </div>
              <div className="stat-info">
                <span className="stat-label">Not Willing</span>
                <span className="stat-value">{stats.notWillingCount}</span>
              </div>
            </div>

            <div className="stat-card yellow">
              <div className="stat-icon yellow"><HiOutlineClock /></div>
              <div className="stat-info">
                <span className="stat-label">Pending</span>
                <span className="stat-value">{stats.pendingCount}</span>
              </div>
            </div>
          </div>

          {/* Department-wise Summary & 1-Click Form Downloads */}
          <div className="data-table-wrapper" style={{ marginBottom: '24px' }}>
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '10px',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Department-wise Willingness Summary — {report.drive.companyName}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Click any department row to filter students below, or download that department&apos;s official willingness form directly
                </p>
              </div>
              {selectedDept !== 'ALL' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSelectedDept('ALL')}
                >
                  Show All Departments
                </button>
              )}
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th style={{ textAlign: 'center' }}>Total</th>
                    <th style={{ textAlign: 'center' }}>Eligible</th>
                    <th style={{ textAlign: 'center' }}>Willing</th>
                    <th style={{ textAlign: 'center' }}>Not Willing</th>
                    <th style={{ textAlign: 'center' }}>Pending</th>
                    <th style={{ textAlign: 'center' }}>Response %</th>
                    <th style={{ textAlign: 'center' }}>Download Department Form</th>
                  </tr>
                </thead>
                <tbody>
                  {(report.deptSummary || []).map((d) => {
                    const isActive = selectedDept === d.department;
                    return (
                      <tr
                        key={d.department}
                        onClick={() => setSelectedDept(isActive ? 'ALL' : d.department)}
                        style={{
                          cursor: 'pointer',
                          background: isActive ? 'rgba(11, 29, 55, 0.05)' : undefined,
                        }}
                      >
                        <td>
                          <span className={`badge ${isActive ? 'badge-primary' : 'badge-info'}`} style={{ fontWeight: 700 }}>
                            {d.department}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{d.totalStudents}</td>
                        <td style={{ textAlign: 'center' }}>{d.eligibleCount}</td>
                        <td style={{ textAlign: 'center', color: '#059669', fontWeight: 700 }}>{d.willingCount}</td>
                        <td style={{ textAlign: 'center', color: '#dc2626', fontWeight: 700 }}>{d.notWillingCount}</td>
                        <td style={{ textAlign: 'center', color: '#d97706', fontWeight: 600 }}>{d.pendingCount}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{d.responseRate}%</td>
                        <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={d.totalStudents === 0}
                              onClick={() => handleDownloadExcel(d.department)}
                              title={`Download ${d.department} Excel`}
                            >
                              <HiOutlineTable /> Excel
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={d.totalStudents === 0}
                              onClick={() => handleDownloadPDF(d.department)}
                              title={`Download ${d.department} Official PDF Form`}
                            >
                              <HiOutlineDocumentDownload /> PDF Form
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

          {/* Student Willingness List */}
          <div className="data-table-wrapper">
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '10px',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                Student Willingness Records ({records.length})
              </h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Showing {selectedDept === 'ALL' ? 'all eligible departments' : `${selectedDept} department`}
                {selectedBatch !== 'ALL' ? ` • Batch ${selectedBatch}` : ''}
              </span>
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Roll No</th>
                    <th>Student Name</th>
                    <th>Dept</th>
                    <th>Batch</th>
                    <th>CGPA / Arr</th>
                    <th>Eligibility</th>
                    <th>Willingness</th>
                    <th>Reason / Role</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedRecords.length === 0 ? (
                    <tr>
                      <td colSpan={10}>
                        <div className="empty-state">
                          <div className="empty-icon"><HiOutlineUserGroup /></div>
                          <p className="empty-title">No matching students</p>
                          <p className="empty-text">Try adjusting the department, batch, or status filter.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    paginatedRecords.map((r, idx) => (
                      <tr key={r._id}>
                        <td>{(page - 1) * PAGE_SIZE + idx + 1}</td>
                        <td style={{ fontWeight: 700 }}>{r.rollNumber}</td>
                        <td style={{ fontWeight: 600 }}>
                          <div>{r.name}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                            {r.phone || r.email}
                          </div>
                        </td>
                        <td><span className="badge badge-info">{r.department}</span></td>
                        <td>{r.batch}</td>
                        <td>
                          <strong>{r.cgpa ? Number(r.cgpa).toFixed(2) : '0.00'}</strong>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginLeft: '6px' }}>
                            ({r.currentArrears || 0} arr)
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${r.isEligible ? 'badge-success' : 'badge-error'}`}>
                            {r.isEligible ? 'Eligible' : 'Ineligible'}
                          </span>
                        </td>
                        <td>
                          {r.willingnessStatus === 'willing' ? (
                            <span className="badge badge-success">✓ Willing</span>
                          ) : r.willingnessStatus === 'not_willing' ? (
                            <span
                              className="badge"
                              style={{
                                background: 'rgba(239, 68, 68, 0.12)',
                                color: '#dc2626',
                                border: '1px solid rgba(239, 68, 68, 0.25)',
                              }}
                            >
                              ✕ Not Willing
                            </span>
                          ) : (
                            <span className="badge badge-warning">⏳ Pending</span>
                          )}
                        </td>
                        <td style={{ maxWidth: '240px', fontSize: '0.8rem' }}>
                          {r.preferredRole && (
                            <div style={{ fontWeight: 600, color: '#0b1d37' }}>
                              Role: {r.preferredRole}
                            </div>
                          )}
                          <div style={{ color: 'var(--text-secondary)' }}>
                            {r.reason || (r.willingnessStatus === 'pending' ? 'Not yet submitted' : '-')}
                          </div>
                        </td>
                        <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {r.updatedAt || r.submittedAt
                            ? new Date(r.updatedAt || r.submittedAt).toLocaleDateString('en-IN')
                            : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 20px',
                  borderTop: '1px solid var(--border-color)',
                  fontSize: '0.82rem',
                }}
              >
                <span style={{ color: 'var(--text-muted)' }}>
                  Page {page} of {totalPages} ({records.length} students)
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
};

export default WillingnessFormsPage;
