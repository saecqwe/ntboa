import { db } from '@/services/firebase/config';
import { collection, query, where, getDocs } from 'firebase/firestore';

export const getReferees = async (evaluatorId) => {
  try {
    const refereesQuery = query(
      collection(db, 'users'),
      where('role', '==', 'referee')
    );
    const evaluatableEvaluatorsQuery = query(
      collection(db, 'users'),
      where('canBeEvaluated', '==', true)
    );
    const assignmentsQuery = evaluatorId
      ? query(collection(db, 'assignments'), where('evaluatorId', '==', evaluatorId))
      : null;

    // Fetch referees, evaluatable evaluators, and assignments in parallel
    const [refereesSnapshot, evaluatableSnapshot, assignmentsSnapshot] = await Promise.all([
      getDocs(refereesQuery),
      getDocs(evaluatableEvaluatorsQuery),
      assignmentsQuery ? getDocs(assignmentsQuery) : Promise.resolve(null),
    ]);

    const officialsMap = new Map();
    const mergeOfficial = (docSnap) => {
      const data = docSnap.data();
      // Exclude disabled accounts and prevent self-evaluation
      if (data.status === 'Disabled' || (evaluatorId && docSnap.id === evaluatorId)) {
        return;
      }
      officialsMap.set(docSnap.id, {
        id: docSnap.id,
        ...data,
      });
    };

    refereesSnapshot.docs.forEach(mergeOfficial);
    evaluatableSnapshot.docs.forEach(mergeOfficial);
    const referees = Array.from(officialsMap.values());

    // Build assignment map
    const assignmentMap = {};
    if (assignmentsSnapshot) {
      assignmentsSnapshot.docs.forEach((doc) => {
        const data = doc.data();
        const scheduledDate = data.scheduledDate?.toDate
          ? data.scheduledDate.toDate()
          : new Date(data.scheduledDate);

        if (data.refereeIds && Array.isArray(data.refereeIds)) {
          data.refereeIds.forEach((refId) => {
            if (!assignmentMap[refId]) {
              assignmentMap[refId] = [];
            }
            assignmentMap[refId].push({
              assignmentId: doc.id,
              location: data.location,
              dateTime: scheduledDate.toISOString(),
              rawDate: scheduledDate,
            });
          });
        }
      });
    }

    // 3. Merge assignment data into referees
    return referees.map(ref => {
      let nextAssignment = null;
      if (assignmentMap[ref.id]) {
        // Sort assignments by date
        const assignments = assignmentMap[ref.id].sort((a, b) => a.rawDate - b.rawDate);
        
        // Find the next upcoming assignment
        const now = new Date();
        const upcoming = assignments.find(a => a.rawDate >= now);
        
        // Use upcoming assignment, or fall back to the most recent one if all are in the past
        nextAssignment = upcoming || assignments[assignments.length - 1];
      }

      return {
        ...ref,
        nextAssignment
      };
    });

  } catch (error) {
    console.error('Error fetching referees:', error);
    return [];
  }
};
