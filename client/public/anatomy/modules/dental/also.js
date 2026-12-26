// @ts-check
// Tooth Atlas: the other names a piece answers to in Name it, beside its anatomical name (and the name the atlas shows it
// by): by its English anatomical name (data.js: tech), the names as written in English. What is here: a name doctors,
// textbooks use for that same piece (its FDI and Universal numbers, "first bicuspid"). What is not: the rest of its hint, the text in
// brackets after its name, which helps to place it and is no answer (an everyday word, where it is, what it does).
// A name that is a piece of the hint counts in every language whose hint has its pieces in the same places; any other
// counts as it is, in every language. Written by hand; tests/unit/atlas-engine/ holds each to a piece of this atlas,
// and to its being that piece's alone or shared with a whole it is part of (answers.js, alsoNames).
/** @type {Record<string, string[]>} */
export default {
	"Upper first premolar": ["first bicuspid"],
	"Lower first premolar": ["first bicuspid"],
	"Upper second premolar": ["second bicuspid"],
	"Lower second premolar": ["second bicuspid"],
	"Upper right central incisor": ["11", "#8"],
	"Upper left central incisor": ["21", "#9"],
	"Lower left central incisor": ["31", "#24"],
	"Lower right central incisor": ["41", "#25"],
	"Upper right lateral incisor": ["12", "#7"],
	"Upper left lateral incisor": ["22", "#10"],
	"Lower left lateral incisor": ["32", "#23"],
	"Lower right lateral incisor": ["42", "#26"],
	"Upper right canine": ["13", "#6"],
	"Upper left canine": ["23", "#11"],
	"Lower left canine": ["33", "#22"],
	"Lower right canine": ["43", "#27"],
	"Upper right first premolar": ["14", "#5", "first bicuspid"],
	"Upper left first premolar": ["24", "#12", "first bicuspid"],
	"Lower left first premolar": ["34", "#21", "first bicuspid"],
	"Lower right first premolar": ["44", "#28", "first bicuspid"],
	"Upper right second premolar": ["15", "#4", "second bicuspid"],
	"Upper left second premolar": ["25", "#13", "second bicuspid"],
	"Lower left second premolar": ["35", "#20", "second bicuspid"],
	"Lower right second premolar": ["45", "#29", "second bicuspid"],
	"Upper right first molar": ["16", "#3"],
	"Upper left first molar": ["26", "#14"],
	"Lower left first molar": ["36", "#19"],
	"Lower right first molar": ["46", "#30"],
	"Upper right second molar": ["17", "#2"],
	"Upper left second molar": ["27", "#15"],
	"Lower left second molar": ["37", "#18"],
	"Lower right second molar": ["47", "#31"],
};
