'use client';

import React, { useState } from 'react';
import { changeUserEmail } from '@/features/authentication/services/authService';

const ChangeEmailSection = ({ currentEmail = '', onEmailUpdated }) => {
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedEmail = newEmail.trim().toLowerCase();

    if (!trimmedEmail || trimmedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setFeedback({ type: 'error', text: 'Please enter a valid email address.' });
      return;
    }

    if (trimmedEmail === (currentEmail || '').trim().toLowerCase()) {
      setFeedback({ type: 'error', text: 'New email must be different from your current email.' });
      return;
    }

    if (!currentPassword.trim()) {
      setFeedback({ type: 'error', text: 'Please enter your current password to confirm.' });
      return;
    }

    setIsSubmitting(true);
    setFeedback({ type: '', text: '' });

    try {
      const result = await changeUserEmail(trimmedEmail, currentPassword);
      const updatedEmail = result?.email || trimmedEmail;
      setNewEmail('');
      setCurrentPassword('');
      setFeedback({
        type: 'success',
        text:
          result?.reauthenticated === false
            ? `Email updated to ${updatedEmail}. Please sign in again with your new email to refresh your session.`
            : `Email updated to ${updatedEmail}. Your account history and ID remain unchanged.`,
      });
      await onEmailUpdated?.(updatedEmail);
    } catch (error) {
      console.error('Failed to change email:', error);
      const code = error?.code || '';
      const msg = error?.message || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setFeedback({ type: 'error', text: 'Current password is incorrect.' });
      } else if (code === 'functions/already-exists' || msg.toLowerCase().includes('already in use')) {
        setFeedback({ type: 'error', text: 'That email address is already in use by another account.' });
      } else if (code === 'auth/too-many-requests') {
        setFeedback({ type: 'error', text: 'Too many attempts. Please wait a moment and try again.' });
      } else {
        setFeedback({ type: 'error', text: msg || 'Failed to update email. Please try again.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className='bg-[#1b1b1b] rounded-2xl sm:rounded-3xl p-6 sm:p-8 border border-[#2b2b2b] shadow-2xl mb-6 sm:mb-8'>
      <h2 className='text-xl sm:text-2xl font-bold heading text-white mb-2'>
        Change Email
      </h2>
      <p className='text-white/60 text-sm mb-6'>
        Update your login email address. Your password, account ID, and evaluation history will stay intact.
      </p>

      {feedback.text && (
        <div
          className={`mb-5 p-3.5 rounded-lg text-sm font-medium border ${
            feedback.type === 'success'
              ? 'bg-green-900/40 text-green-300 border-green-500/40'
              : 'bg-red-900/40 text-red-300 border-red-500/40'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form onSubmit={handleSubmit} className='space-y-4 sm:space-y-6'>
        <div className='grid grid-cols-1 gap-4 sm:gap-6'>
          <div>
            <label
              htmlFor='change-email-new'
              className='block text-sm font-semibold text-white/90 mb-2'
            >
              New Email Address <span className='text-red-400 ml-1'>*</span>
            </label>
            <input
              type='email'
              id='change-email-new'
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
              autoComplete='email'
              className='w-full p-3 bg-[#2b2b2b] border border-[#3b3b3b] rounded-lg text-white placeholder-white/50 focus:border-[#c41414] focus:ring-1 focus:ring-[#c41414] focus:outline-none transition-colors'
              placeholder='Enter new email address'
            />
          </div>

          <div>
            <label
              htmlFor='change-email-password'
              className='block text-sm font-semibold text-white/90 mb-2'
            >
              Current Password <span className='text-red-400 ml-1'>*</span>
            </label>
            <input
              type='password'
              id='change-email-password'
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              autoComplete='current-password'
              className='w-full p-3 bg-[#2b2b2b] border border-[#3b3b3b] rounded-lg text-white placeholder-white/50 focus:border-[#c41414] focus:ring-1 focus:ring-[#c41414] focus:outline-none transition-colors'
              placeholder='Enter current password to confirm'
            />
          </div>
        </div>

        <div className='flex justify-end pt-2'>
          <button
            type='submit'
            disabled={isSubmitting || !newEmail.trim() || !currentPassword.trim()}
            className='bg-[#c41414] hover:bg-[#d41515] disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-6 py-3 rounded-lg font-semibold transition-colors min-w-32 cursor-pointer'
          >
            {isSubmitting ? 'Updating...' : 'Change Email'}
          </button>
        </div>
      </form>
    </section>
  );
};

export default ChangeEmailSection;
