// @ts-check
// Nerve Atlas: the other names a piece answers to in Name it, beside its anatomical name (and the name the atlas shows it
// by): by its English anatomical name (data.js: tech), the names as written in English. What is here: a name doctors,
// textbooks use for that same piece (the cranial nerves' numbers, "V1"). What is not: the rest of its hint, the text in
// brackets after its name, which helps to place it and is no answer (an everyday word, where it is, what it does).
// A name that is a piece of the hint counts in every language whose hint has its pieces in the same places; any other
// counts as it is, in every language. Written by hand; tests/unit/atlas-engine/ holds each to a piece of this atlas,
// and to its being that piece's alone or shared with a whole it is part of (answers.js, alsoNames).
/** @type {Record<string, string[]>} */
export default {
	"Olfactory nerve (I)": ["I"],
	"Optic nerve (II)": ["II"],
	"Oculomotor nerve (III)": ["III"],
	"Trochlear nerve (IV)": ["IV"],
	"Trigeminal nerve (V)": ["V"],
	"Abducens nerve (VI)": ["VI"],
	"Facial nerve (VII)": ["VII"],
	"Vestibulocochlear nerve (VIII)": ["VIII"],
	"Glossopharyngeal nerve (IX)": ["IX"],
	"Vagus nerve (X)": ["X"],
	"Accessory nerve (XI)": ["XI"],
	"Hypoglossal nerve (XII)": ["XII"],
	"Ophthalmic nerve": ["V1"],
	"Maxillary nerve": ["V2"],
	"Mandibular nerve": ["V3"],
};
