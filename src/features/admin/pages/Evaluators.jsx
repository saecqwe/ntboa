'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { collection, query, where, onSnapshot, doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, functions } from '@/services/firebase/config';
import { httpsCallable } from 'firebase/functions';
import { createUser } from '@/features/authentication/services/authService';
import AdminSidebar from '@/features/admin/components/AdminSidebar';
import { HiMenu, HiPlus, HiPencil, HiTrash, HiX, HiChevronDown, HiCheck, HiChevronUp, HiSelector } from 'react-icons/hi';
import toast, { Toaster } from 'react-hot-toast';
import TableRowSkeleton from '@/ui/skeletons/TableRowSkeleton';

// ---------------------------------------------------------------------------
// Module-level cache — survives component unmounts (tab switches).
// On the first visit: loaded=false → shows skeleton → populates cache.
// On subsequent visits: loaded=true → renders immediately from memory.
// ---------------------------------------------------------------------------
let globalEvaluatorsCache = {
  evaluators: [],
  loaded: false,
  timestamp: 0,
};

const EvaluatorsPage = () => {
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  // Data State — initialize immediately from module-level cache if available
  const [evaluators, setEvaluators] = useState(() => globalEvaluatorsCache.evaluators);
  const [showDeleted, setShowDeleted] = useState(false);
  const [sortConfig, setSortConfig] = useState({ key: 'displayName', direction: 'asc' });
  // Only show skeleton on the very first load (cache is empty)
  const [loading, setLoading] = useState(() => !globalEvaluatorsCache.loaded);
  const [actionLoading, setActionLoading] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
  });

  const [editFormData, setEditFormData] = useState({
    id: '',
    fullName: '',
    email: '',
    roleMode: 'evaluator',
  });
  const [editingEvaluator, setEditingEvaluator] = useState(null);

  useEffect(() => {
    // If cache is already populated, render it immediately and still set up
    // the real-time listener in the background to catch any remote changes.
    if (globalEvaluatorsCache.loaded) {
      setEvaluators(globalEvaluatorsCache.evaluators);
      setLoading(false);
    }

    const q = query(collection(db, 'users'), where('role', '==', 'evaluator'));

    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const evaluatorsData = [];
      querySnapshot.forEach((docSnap) => {
        const data = docSnap.data();
        evaluatorsData.push({
          id: docSnap.id,
          ...data,
          joinedDate: data.createdAt?.seconds
            ? new Date(data.createdAt.seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
            : 'N/A',
        });
      });

      // Update module-level cache so next tab switch is instant
      globalEvaluatorsCache = {
        evaluators: evaluatorsData,
        loaded: true,
        timestamp: Date.now(),
      };

      setEvaluators(evaluatorsData);
      setLoading(false);
    }, (error) => {
      console.error('Error fetching evaluators:', error);
      toast.error('Failed to load evaluators.');
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleAddEvaluator = () => {
    setShowAddModal(true);
  };

  const handleCloseAddModal = () => {
    setShowAddModal(false);
    setFormData({
      fullName: '',
      email: '',
      password: '',
    });
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSubmitEvaluator = async (e) => {
    e.preventDefault();
    setActionLoading(true);

    try {
      // 1. Create Auth User (using secondary app to avoid admin logout)
      const userCredential = await createUser(formData.email, formData.password);
      const uid = userCredential.user.uid;

      // 2. Create Firestore Document
      await setDoc(doc(db, 'users', uid), {
        uid: uid,
        displayName: formData.fullName,
        email: formData.email,
        role: 'evaluator',
        status: 'Active',
        createdAt: serverTimestamp(),
        evaluationsMade: 0, // Initialize stats
        photoURL: '',
      });

      toast.success("Evaluator added successfully!");
      handleCloseAddModal();
    } catch (error) {
      console.error('Error creating evaluator:', error);
      if (error.code === 'auth/email-already-in-use') {
        toast.error("Email is already in use.");
      } else {
        toast.error("Failed to add evaluator: " + error.message);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleEditEvaluator = (evaluator, e) => {
    e.stopPropagation();
    const initialRoleMode =
      evaluator.role === 'referee'
        ? 'referee'
        : (evaluator.canBeEvaluated ? 'dual' : 'evaluator');

    setEditingEvaluator(evaluator);
    setEditFormData({
      id: evaluator.id,
      fullName: evaluator.displayName || '',
      email: evaluator.email || '',
      roleMode: initialRoleMode,
    });
    setShowEditModal(true);
  };

  const handleCloseEditModal = () => {
    setShowEditModal(false);
    setEditingEvaluator(null);
    setEditFormData({
      id: '',
      fullName: '',
      email: '',
      roleMode: 'evaluator',
    });
  };

  const handleEditInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setEditFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
  };

  const handleUpdateEvaluator = async (e) => {
    e.preventDefault();
    if (!editingEvaluator) return;
    setActionLoading(true);

    const nextEmail = (editFormData.email || '').trim().toLowerCase();
    const currentEmail = (editingEvaluator.email || '').trim().toLowerCase();
    const emailChanged =
      editingEvaluator.status !== 'Disabled' &&
      Boolean(nextEmail) &&
      nextEmail !== currentEmail;

    const nextRole = editFormData.roleMode === 'referee' ? 'referee' : 'evaluator';
    const nextCanBeEvaluated = editFormData.roleMode === 'dual';
    const switchedToRefereeOnly = nextRole === 'referee' && editingEvaluator.role === 'evaluator';

    try {
      if (emailChanged) {
        const updateUserEmailFn = httpsCallable(functions, 'updateUserEmail');
        await updateUserEmailFn({
          uid: editingEvaluator.id,
          newEmail: nextEmail,
        });
      }

      const evaluatorRef = doc(db, 'users', editingEvaluator.id);
      const updatePayload = {
        displayName: editFormData.fullName.trim(),
        role: nextRole,
        canBeEvaluated: nextCanBeEvaluated,
      };
      if ((nextCanBeEvaluated || nextRole === 'referee') && !editingEvaluator.tier) {
        updatePayload.tier = 'Tier 100';
      }
      if (nextRole === 'referee') {
        if (typeof editingEvaluator.avgScore !== 'number') updatePayload.avgScore = 0;
        if (typeof editingEvaluator.evaluations !== 'number') updatePayload.evaluations = 0;
        if (typeof editingEvaluator.evaluationsCount !== 'number') updatePayload.evaluationsCount = 0;
        if (typeof editingEvaluator.totalScoreSum !== 'number') updatePayload.totalScoreSum = 0;
        if (typeof editingEvaluator.suggestedTier !== 'string') updatePayload.suggestedTier = '';
      }

      await updateDoc(evaluatorRef, updatePayload);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('ntboa:usersUpdated'));
      }

      if (switchedToRefereeOnly) {
        toast.success('Switched to Referee Only! They now appear in the Referees roster and sign in via the Referee portal.');
      } else {
        toast.success(
          emailChanged
            ? 'Evaluator updated! Password is unchanged; they will sign in with the new email.'
            : 'Evaluator updated successfully!'
        );
      }
      handleCloseEditModal();
    } catch (error) {
      console.error('Error updating evaluator:', error);
      toast.error(error?.message || 'Failed to update evaluator.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteEvaluator = async (id, e) => {
    e.stopPropagation();
    if (window.confirm('Are you sure you want to remove this evaluator? Their account will be removed and disabled, but history is kept.')) {
      try {
        const suspendUserFn = httpsCallable(functions, 'suspendUser');
        await suspendUserFn({ uid: id });
        toast.success('Evaluator account removed successfully.');
      } catch (error) {
        console.error('Error removing evaluator:', error);
        toast.error('Failed to remove evaluator: ' + error.message);
      }
    }
  };

  const filteredEvaluators = evaluators.filter((evaluator) => {
    if (!showDeleted && evaluator.status === 'Disabled') {
      return false;
    }
    return true;
  });

  const handleSort = (key) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return {
          key,
          direction: prev.direction === 'asc' ? 'desc' : 'asc',
        };
      }
      return {
        key,
        direction: 'asc',
      };
    });
  };

  const renderSortIcon = (columnKey) => {
    if (sortConfig.key === columnKey) {
      return sortConfig.direction === 'asc' ? (
        <HiChevronUp className='w-4 h-4 text-accent inline-block transition-transform shrink-0' />
      ) : (
        <HiChevronDown className='w-4 h-4 text-accent inline-block transition-transform shrink-0' />
      );
    }
    return (
      <HiSelector className='w-4 h-4 text-[#9ca3af]/50 group-hover:text-white inline-block transition-colors shrink-0' />
    );
  };

  const sortedEvaluators = useMemo(() => {
    const list = [...filteredEvaluators];
    if (!sortConfig.key) return list;

    const { key, direction } = sortConfig;
    const factor = direction === 'asc' ? 1 : -1;

    return list.sort((a, b) => {
      let comparison = 0;

      switch (key) {
        case 'displayName':
          comparison = (a.displayName || '').localeCompare(b.displayName || '', undefined, { sensitivity: 'base' });
          break;
        case 'email':
          comparison = (a.email || '').localeCompare(b.email || '', undefined, { sensitivity: 'base' });
          break;
        case 'evaluationsMade': {
          const countA = Number(a.evaluationsMade) || 0;
          const countB = Number(b.evaluationsMade) || 0;
          comparison = countA - countB;
          break;
        }
        case 'joinedDate': {
          const timeA = a.createdAt?.seconds || 0;
          const timeB = b.createdAt?.seconds || 0;
          comparison = timeA - timeB;
          break;
        }
        default:
          comparison = 0;
      }

      if (comparison === 0 && key !== 'displayName') {
        comparison = (a.displayName || '').localeCompare(b.displayName || '', undefined, { sensitivity: 'base' });
      }

      return comparison * factor;
    });
  }, [filteredEvaluators, sortConfig]);

  return (
    <div className='flex min-h-screen bg-[#1a1a1a]'>
      <Toaster />
      {/* Sidebar */}
      <AdminSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      {/* Main Content */}
      <main className='flex-1 lg:ml-64 overflow-y-auto'>
        {/* Header */}
        <header className='bg-[#2a2a2a] border-b border-[#3a3a3a] px-4 py-4 lg:px-8 lg:py-6 flex items-center gap-4'>
          {/* Hamburger Menu - Mobile Only */}
          <button
            onClick={() => setSidebarOpen(true)}
            className='lg:hidden text-white hover:bg-white/10 rounded-lg p-2 transition-colors'
          >
            <HiMenu className='w-6 h-6' />
          </button>

          <h1 className='text-fluid-3xl font-semibold text-white heading'>
            Evaluators
          </h1>
        </header>

        {/* Content */}
        <div className='p-4 lg:p-6 pb-20'>
          <div className='max-w-[1400px] mx-auto'>
            {/* Top Bar - Controls */}
            <div className='flex flex-wrap items-center justify-between gap-4 mb-5'>
              {/* Show Deleted Toggle */}
              <label className='flex items-center gap-3 cursor-pointer select-none bg-[#2a2a2a] border border-[#3a3a3a] px-4 py-2.5 rounded-lg hover:border-[#4a4a4a] transition-colors'>
                <span className='text-fluid-sm text-[#9ca3af] font-medium'>
                  Show Deleted
                </span>
                <button
                  type='button'
                  role='switch'
                  aria-checked={showDeleted}
                  onClick={() => setShowDeleted((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${showDeleted ? 'bg-accent' : 'bg-[#4a4a4a]'
                    }`}
                >
                  <span
                    aria-hidden='true'
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${showDeleted ? 'translate-x-5' : 'translate-x-0'
                      }`}
                  />
                </button>
              </label>

              {/* Add Evaluator Button */}
              <button
                type='button'
                onClick={handleAddEvaluator}
                className='flex items-center justify-center gap-2 bg-accent hover:opacity-90 text-white px-5 py-2.5 rounded-lg font-semibold transition-all active:scale-[0.98] text-sm whitespace-nowrap cursor-pointer'
              >
                <HiPlus className='w-4 h-4' />
                Add New Evaluator
              </button>
            </div>

            {/* Evaluators Table */}
            <div className='bg-[#2a2a2a] rounded-[20px] overflow-hidden border border-[#3a3a3a]'>
              <div
                tabIndex={0}
                role='region'
                aria-labelledby='evaluators-table-caption'
                className='responsive-table-wrapper table-scrollbar'
              >
                <table
                  className='responsive-data-table'
                  style={{
                    '--col-2': '"Email"',
                    '--col-3': '"Evaluations"',
                    '--col-4': '"Joined"',
                    '--col-5': '"Actions"',
                  }}
                >
                  <caption id='evaluators-table-caption' className='sr-only'>
                    Evaluators Directory
                  </caption>
                  <colgroup>
                    <col style={{ width: '28%' }} />
                    <col style={{ width: '30%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '16%' }} />
                    <col style={{ width: '12%' }} />
                  </colgroup>
                  <thead>
                    <tr className='bg-[#202020] border-b-2 border-accent/80'>
                      <th
                        scope='col'
                        onClick={() => handleSort('displayName')}
                        className='text-left py-3 px-3.5 text-xs font-bold text-[#e5e7eb] uppercase tracking-wider whitespace-nowrap cursor-pointer select-none hover:bg-white/5 transition-colors group'
                        title='Sort by Evaluator Name'
                      >
                        <div className='flex items-center gap-1.5'>
                          <span>EVALUATOR NAME</span>
                          {renderSortIcon('displayName')}
                        </div>
                      </th>
                      <th
                        scope='col'
                        onClick={() => handleSort('email')}
                        className='text-left py-3 px-3.5 text-xs font-bold text-[#e5e7eb] uppercase tracking-wider whitespace-nowrap cursor-pointer select-none hover:bg-white/5 transition-colors group'
                        title='Sort by Email'
                      >
                        <div className='flex items-center gap-1.5'>
                          <span>EMAIL</span>
                          {renderSortIcon('email')}
                        </div>
                      </th>
                      <th
                        scope='col'
                        onClick={() => handleSort('evaluationsMade')}
                        className='text-left py-3 px-3.5 text-xs font-bold text-[#e5e7eb] uppercase tracking-wider whitespace-nowrap cursor-pointer select-none hover:bg-white/5 transition-colors group'
                        title='Sort by # of Evaluations'
                      >
                        <div className='flex items-center gap-1.5'>
                          <span>EVALUATIONS</span>
                          {renderSortIcon('evaluationsMade')}
                        </div>
                      </th>
                      <th
                        scope='col'
                        onClick={() => handleSort('joinedDate')}
                        className='text-left py-3 px-3.5 text-xs font-bold text-[#e5e7eb] uppercase tracking-wider whitespace-nowrap cursor-pointer select-none hover:bg-white/5 transition-colors group'
                        title='Sort by Joined Date'
                      >
                        <div className='flex items-center gap-1.5'>
                          <span>JOINED DATE</span>
                          {renderSortIcon('joinedDate')}
                        </div>
                      </th>
                      <th
                        scope='col'
                        className='text-right py-3 px-3.5 text-xs font-bold text-[#e5e7eb] uppercase tracking-wider whitespace-nowrap'
                      >
                        ACTIONS
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <TableRowSkeleton rows={6} cols={['w-36', 'w-44', 'w-20', 'w-24', 'w-20']} />
                    ) : sortedEvaluators.length > 0 ? (
                      sortedEvaluators.map((evaluator) => (
                        <tr
                          key={evaluator.id}
                          onClick={() => router.push(`/admin/evaluators/${evaluator.id}`)}
                          className={`border-b border-[#3a3a3a] hover:bg-[#333333] transition-colors cursor-pointer ${evaluator.status === 'Disabled' ? 'opacity-50 grayscale' : ''}`}
                        >
                          <th
                            scope='row'
                            className='py-3 px-3.5 text-left font-normal text-sm text-white text-body min-w-0'
                          >
                            <div className='flex items-center gap-2 min-w-0'>
                              <span className='font-semibold truncate' title={evaluator.displayName}>
                                {evaluator.displayName}
                              </span>
                              {evaluator.canBeEvaluated && (
                                <span
                                  title='Also works as a Referee (can be evaluated)'
                                  className='text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/30 shrink-0'
                                >
                                  + Referee
                                </span>
                              )}
                              {evaluator.status === 'Disabled' && (
                                <span className='text-xs font-semibold px-2 py-0.5 rounded bg-red-500/20 text-red-400 border border-red-500/30 shrink-0'>
                                  Suspended
                                </span>
                              )}
                            </div>
                          </th>
                          <td className='py-3 px-3.5 text-sm text-white text-body min-w-0'>
                            <span className='block truncate' title={evaluator.email}>
                              {evaluator.email}
                            </span>
                          </td>
                          <td className='py-3 px-3.5 text-sm text-white text-body md:text-center whitespace-nowrap tabular-nums'>
                            {evaluator.evaluationsMade || 0}
                          </td>
                          <td className='py-3 px-3.5 text-sm text-white text-body whitespace-nowrap'>
                            {evaluator.joinedDate}
                          </td>
                          <td className='py-3 px-3.5 text-right'>
                            <div className='flex items-center justify-end gap-1.5'>
                              <button
                                type='button'
                                onClick={(e) => handleEditEvaluator(evaluator, e)}
                                className='p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer disabled:cursor-not-allowed'
                                title='Edit'
                                aria-label={`Edit ${evaluator.displayName}`}
                                disabled={evaluator.status === 'Disabled'}
                              >
                                <HiPencil className={`w-4 h-4 lg:w-5 lg:h-5 ${evaluator.status === 'Disabled' ? 'text-gray-500' : 'text-[#22c55e]'}`} />
                              </button>
                              <button
                                type='button'
                                onClick={(e) =>
                                  handleDeleteEvaluator(evaluator.id, e)
                                }
                                className='p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer disabled:cursor-not-allowed'
                                title='Delete'
                                aria-label={`Remove ${evaluator.displayName}`}
                                disabled={evaluator.status === 'Disabled'}
                              >
                                <HiTrash className={`w-4 h-4 lg:w-5 lg:h-5 ${evaluator.status === 'Disabled' ? 'text-gray-500' : 'text-[#ef4444]'}`} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr className='table-empty-row'>
                        <td colSpan={5} className='text-center py-12'>
                          <p className='text-sm text-[#9ca3af] text-body'>
                            {evaluators.length > 0 && !showDeleted
                              ? 'No active evaluators found.'
                              : 'No evaluators found.'}
                          </p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer */}
              <div className='px-4 py-3 border-t border-[#3a3a3a]'>
                <p className='text-xs sm:text-sm text-[#9ca3af] text-body text-center tabular-nums'>
                  Showing {filteredEvaluators.length} {filteredEvaluators.length === 1 ? 'evaluator' : 'evaluators'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Add Evaluator Modal */}
      {showAddModal && (
        <div className='fixed inset-0 z-50 flex items-center justify-center p-4'>
          {/* Overlay */}
          <div
            className='absolute inset-0 bg-black/70'
            onClick={handleCloseAddModal}
          ></div>

          {/* Modal */}
          <div className='relative bg-[#2a2a2a] rounded-[20px] w-full max-w-lg overflow-hidden z-10 border border-[#3a3a3a]'>
            {/* Header */}
            <div className='bg-accent px-6 py-5 flex items-center justify-between'>
              <h2 className='text-fluid-2xl font-semibold text-white heading'>
                Add New Evaluator
              </h2>
              <button
                onClick={handleCloseAddModal}
                className='text-white hover:opacity-80 transition-opacity'
              >
                <HiX className='w-6 h-6' />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmitEvaluator} className='p-6'>
              {/* Full Name */}
              <div className='mb-5'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Full Name
                </label>
                <input
                  type='text'
                  name='fullName'
                  value={formData.fullName}
                  onChange={handleInputChange}
                  placeholder='John Doe'
                  required
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a]'
                />
              </div>

              {/* Email Address */}
              <div className='mb-5'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Email Address
                </label>
                <input
                  type='email'
                  name='email'
                  value={formData.email}
                  onChange={handleInputChange}
                  placeholder='john.doe@gmailntboa.com'
                  required
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a]'
                />
              </div>

              {/* Temporary Password */}
              <div className='mb-6'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Temporary Password
                </label>
                <input
                  type='password'
                  name='password'
                  value={formData.password}
                  onChange={handleInputChange}
                  placeholder='••••••••••'
                  required
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a]'
                />
              </div>

              {/* Buttons */}
              <div className='flex gap-3'>
                <button
                  type='button'
                  onClick={handleCloseAddModal}
                  disabled={actionLoading}
                  className='flex-1 bg-[#3a3a3a] hover:bg-[#4a4a4a] text-white px-6 py-3 rounded-lg font-medium transition-all text-fluid-base text-body border border-[#4a4a4a]'
                >
                  Cancel
                </button>
                <button
                  type='submit'
                  disabled={actionLoading}
                  className='flex-1 bg-accent hover:opacity-90 text-white px-6 py-3 rounded-lg font-semibold transition-all active:scale-[0.98] text-fluid-base flex justify-center items-center'
                >
                  {actionLoading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : 'Add Evaluator'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Evaluator Modal */}
      {showEditModal && (
        <div className='fixed inset-0 z-50 flex items-center justify-center p-4'>
          {/* Overlay */}
          <div
            className='absolute inset-0 bg-black/70'
            onClick={handleCloseEditModal}
          ></div>

          {/* Modal */}
          <div className='relative bg-[#2a2a2a] rounded-[20px] w-full max-w-lg overflow-hidden z-10 border border-[#3a3a3a]'>
            {/* Header */}
            <div className='bg-accent px-6 py-5 flex items-center justify-between'>
              <h2 className='text-fluid-2xl font-semibold text-white heading'>
                Edit Evaluator
              </h2>
              <button
                onClick={handleCloseEditModal}
                className='text-white hover:opacity-80 transition-opacity'
              >
                <HiX className='w-6 h-6' />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleUpdateEvaluator} className='p-6'>
              {/* Full Name */}
              <div className='mb-5'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Full Name
                </label>
                <input
                  type='text'
                  name='fullName'
                  value={editFormData.fullName}
                  onChange={handleEditInputChange}
                  placeholder='John Doe'
                  required
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a]'
                />
              </div>

              {/* Email Address */}
              <div className='mb-6'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Email Address
                </label>
                <input
                  type='email'
                  name='email'
                  value={editFormData.email}
                  onChange={handleEditInputChange}
                  placeholder='evaluator@example.com'
                  required
                  disabled={editingEvaluator?.status === 'Disabled'}
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a] disabled:opacity-50 disabled:cursor-not-allowed'
                />
                <p className='text-xs text-[#9ca3af] mt-1.5'>
                  {editingEvaluator?.status === 'Disabled'
                    ? 'Email cannot be changed for a disabled account.'
                    : "The user's password stays the same, and they'll be asked to sign in again with the new email."}
                </p>
              </div>

              {/* Account Role */}
              <div className='mb-6'>
                <label className='block text-white text-fluid-base text-body mb-2'>
                  Account Role
                </label>
                <select
                  name='roleMode'
                  value={editFormData.roleMode}
                  onChange={handleEditInputChange}
                  disabled={editingEvaluator?.status === 'Disabled'}
                  className='w-full bg-[#3a3a3a] text-white placeholder-[#6b7280] rounded-lg px-4 py-3 text-fluid-base text-body focus:outline-none focus:ring-2 focus:ring-accent/50 transition-all border border-[#4a4a4a] disabled:opacity-50 disabled:cursor-not-allowed'
                >
                  <option value='evaluator'>Evaluator Only</option>
                  <option value='dual'>Evaluator &amp; Referee (Dual Role)</option>
                  <option value='referee'>Referee Only</option>
                </select>
                <p className='text-xs text-[#9ca3af] mt-1.5'>
                  {editFormData.roleMode === 'evaluator' &&
                    'Evaluates games only via the Evaluator portal.'}
                  {editFormData.roleMode === 'dual' &&
                    'Signs in via the Evaluator portal, can evaluate others, and also appears on the Referee roster so other evaluators can evaluate them.'}
                  {editFormData.roleMode === 'referee' &&
                    'Moves this account to Referee Only. They will sign in via the Referee portal instead, and all past history stays intact.'}
                </p>
              </div>

              {/* Buttons */}
              <div className='flex gap-3'>
                <button
                  type='button'
                  onClick={handleCloseEditModal}
                  disabled={actionLoading}
                  className='flex-1 bg-[#3a3a3a] hover:bg-[#4a4a4a] text-white px-6 py-3 rounded-lg font-medium transition-all text-fluid-base text-body border border-[#4a4a4a]'
                >
                  Cancel
                </button>
                <button
                  type='submit'
                  disabled={actionLoading}
                  className='flex-1 bg-accent hover:opacity-90 text-white px-6 py-3 rounded-lg font-semibold transition-all active:scale-[0.98] text-fluid-base flex justify-center items-center'
                >
                  {actionLoading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : 'Update Evaluator'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default EvaluatorsPage;

