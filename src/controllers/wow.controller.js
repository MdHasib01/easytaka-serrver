import { WowOffer, WOW_TAGS } from '../models/WowOffer.js';
import { WowSubmission } from '../models/WowSubmission.js';
import { OPEN_STATUSES } from '../models/rewards.common.js';
import { ApiError } from '../utils/ApiError.js';
import { isAdminRole } from '../models/User.js';
import { objectId, optionalUrl, money, requireStr, screenshots, str } from '../utils/rewardInput.js';
import { signalApprovalsChanged } from '../services/claimable.service.js';
import { emitToMembers } from '../realtime/socket.js';

const isAdmin = (req) => isAdminRole(req.user.role);

function offerOpenForSubmissions(offer) {
  if (!offer.isActive) return 'This offer is closed';
  if (offer.deadline && offer.deadline.getTime() < Date.now()) return 'This offer has expired';
  if (offer.maxApprovals > 0 && offer.approvedCount >= offer.maxApprovals) return 'All slots for this offer are filled';
  return '';
}

// GET /api/wow-offers            → active offers + the caller's submission for each
// GET /api/wow-offers?all=1      → (admin) every offer, newest first
export async function listOffers(req, res) {
  const all = isAdmin(req) && req.query.all === '1';
  const filter = all ? {} : { isActive: true };
  const offers = await WowOffer.find(filter).sort({ createdAt: -1 }).limit(100);

  const mine = await WowSubmission.find({ user: req.user._id, offer: { $in: offers.map((o) => o._id) } });
  const byOffer = new Map(mine.map((s) => [s.offer.toString(), s]));

  res.json({
    success: true,
    offers: offers.map((o) => {
      const json = o.toJSON();
      const sub = byOffer.get(o._id.toString());
      return {
        ...json,
        closedReason: offerOpenForSubmissions(o),
        mySubmission: sub ? sub.toJSON() : null,
      };
    }),
  });
}

function readOfferBody(body, partial) {
  const out = {};
  if (!partial || body.title !== undefined) out.title = requireStr(body.title, 'Title', 120);
  if (!partial || body.description !== undefined) out.description = str(body.description, 1500);
  if (!partial || body.rewardBdt !== undefined) out.rewardBdt = money(body.rewardBdt, 'Reward');
  if (body.tag !== undefined) {
    if (!WOW_TAGS.includes(body.tag)) throw ApiError.badRequest(`Tag must be one of: ${WOW_TAGS.join(', ')}`);
    out.tag = body.tag;
  }
  if (body.deadline !== undefined) {
    if (body.deadline === null || body.deadline === '') out.deadline = null;
    else {
      const d = new Date(body.deadline);
      if (Number.isNaN(d.getTime())) throw ApiError.badRequest('Invalid deadline');
      out.deadline = d;
    }
  }
  if (body.maxApprovals !== undefined) {
    const n = Number(body.maxApprovals);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw ApiError.badRequest('Max approvals must be 0 or more');
    out.maxApprovals = n;
  }
  if (body.isActive !== undefined) out.isActive = Boolean(body.isActive);
  return out;
}

// POST /api/wow-offers (admin)
export async function createOffer(req, res) {
  const data = readOfferBody(req.body ?? {}, false);
  const offer = await WowOffer.create({ ...data, createdBy: req.user._id });
  emitToMembers('wow:changed', { at: Date.now() });
  res.status(201).json({ success: true, offer });
}

// PATCH /api/wow-offers/:id (admin)
export async function updateOffer(req, res) {
  objectId(req.params.id, 'offer');
  const data = readOfferBody(req.body ?? {}, true);
  const offer = await WowOffer.findByIdAndUpdate(req.params.id, { $set: data }, { returnDocument: 'after', runValidators: true });
  if (!offer) throw ApiError.notFound('Offer not found');
  emitToMembers('wow:changed', { at: Date.now() });
  res.json({ success: true, offer });
}

// DELETE /api/wow-offers/:id (admin)
// Refused while any submission still needs a decision or a resubmission: approving it needs the offer.
// Reviewed submissions keep their own copy of the title and reward, so history is unaffected.
export async function deleteOffer(req, res) {
  objectId(req.params.id, 'offer');
  const offer = await WowOffer.findById(req.params.id);
  if (!offer) throw ApiError.notFound('Offer not found');

  const waiting = await WowSubmission.countDocuments({
    offer: offer._id,
    status: { $in: [...OPEN_STATUSES, 'Revision Required'] },
  });
  if (waiting > 0) {
    throw ApiError.badRequest(
      `${waiting} submission${waiting === 1 ? ' is' : 's are'} still waiting on this offer. Review ${
        waiting === 1 ? 'it' : 'them'
      } first, or close the offer instead.`
    );
  }

  await offer.deleteOne();
  emitToMembers('wow:changed', { at: Date.now() });
  res.json({ success: true });
}

// POST /api/wow-offers/:id/submit  { proofLink, screenshots, note }
// New submission, or a resubmission of one marked 'Revision Required'.
export async function submitOffer(req, res) {
  objectId(req.params.id, 'offer');
  const offer = await WowOffer.findById(req.params.id);
  if (!offer) throw ApiError.notFound('Offer not found');

  const body = req.body ?? {};
  const proofLink = optionalUrl(body.proofLink, 'Proof link');
  const shots = screenshots(body.screenshots);
  const note = str(body.note, 1000);
  if (!proofLink && shots.length === 0) {
    throw ApiError.badRequest('Add a proof link or at least one screenshot');
  }

  const existing = await WowSubmission.findOne({ offer: offer._id, user: req.user._id });
  if (existing) {
    if (existing.status !== 'Revision Required') {
      throw ApiError.badRequest(`You already submitted this offer (${existing.status})`);
    }
    existing.set({ proofLink, screenshots: shots, note, status: 'Under Review', reviewerNote: 'Revised proof resubmitted.' });
    await existing.save();
    signalApprovalsChanged();
    return res.json({ success: true, submission: existing });
  }

  const closed = offerOpenForSubmissions(offer);
  if (closed) throw ApiError.badRequest(closed);

  let submission;
  try {
    submission = await WowSubmission.create({
      offer: offer._id,
      user: req.user._id,
      offerTitle: offer.title,
      rewardBdt: offer.rewardBdt,
      proofLink,
      screenshots: shots,
      note,
    });
  } catch (err) {
    if (err?.code === 11000) throw ApiError.badRequest('You already submitted this offer');
    throw err;
  }
  signalApprovalsChanged();
  res.status(201).json({ success: true, submission });
}

// GET /api/wow-offers/submissions/mine
export async function mySubmissions(req, res) {
  const submissions = await WowSubmission.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(100)
    .populate('reviewer', 'fullName avatar');
  res.json({ success: true, submissions });
}
