// @ts-check
// Bone Landmarks: the other names a piece answers to in Name it, beside its anatomical name (and the name the atlas shows it
// by): by its English anatomical name (data.js: tech), the names as written in English. What is here: a name doctors,
// textbooks use for that same piece ("bicipital groove", "angle of Louis"). What is not: the rest of its hint, the text in
// brackets after its name, which helps to place it and is no answer (an everyday word, where it is, what it does).
// A name that is a piece of the hint counts in every language whose hint has its pieces in the same places; any other
// counts as it is, in every language. Written by hand; tests/unit/atlas-engine/ holds each to a piece of this atlas,
// and to its being that piece's alone or shared with a whole it is part of (answers.js, alsoNames).
/** @type {Record<string, string[]>} */
export default {
	"Fibular trochlea": ["peroneal tubercle"],
	"Groove for the fibularis longus tendon": ["peroneal sulcus"],
	"Impression for the costoclavicular ligament": ["costal tuberosity"],
	"Suprascapular notch": ["scapular notch"],
	"Spinoglenoid notch": ["great scapular notch"],
	"Medial border of the scapula": ["vertebral border"],
	"Lateral border of the scapula": ["axillary border"],
	"Crest of the greater tubercle": ["lateral lip of the bicipital groove"],
	"Crest of the lesser tubercle": ["medial lip of the bicipital groove"],
	"Intertubercular sulcus": ["bicipital groove"],
	"Radial groove": ["spiral groove"],
	"Hook of the hamate": ["hamulus"],
	"Tubercle of the trapezium": ["ridge of the trapezium"],
	"Dens (odontoid process)": ["odontoid process"],
	"Jugular (suprasternal) notch": ["suprasternal notch"],
	"Sternal angle": ["angle of Louis"],
	"Orbital plate of the ethmoid": ["lamina papyracea"],
};
