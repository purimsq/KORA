// @ts-check
// Joint Atlas: the other names a piece answers to in Name it, beside its anatomical name (and the name the atlas shows it
// by): by its English anatomical name (data.js: tech), the names as written in English. What is here: a name doctors,
// textbooks use for that same piece ("ACL", "Tommy John ligament", "spring ligament"). What is not: the rest of its hint, the text in
// brackets after its name, which helps to place it and is no answer (an everyday word, where it is, what it does).
// A name that is a piece of the hint counts in every language whose hint has its pieces in the same places; any other
// counts as it is, in every language. Written by hand; tests/unit/atlas-engine/ holds each to a piece of this atlas,
// and to its being that piece's alone or shared with a whole it is part of (answers.js, alsoNames).
/** @type {Record<string, string[]>} */
export default {
	"Articular capsule of temporomandibular joint": ["TMJ capsule"],
	"Articular disc of temporomandibular joint": ["TMJ disc"],
	"Median cricothyroid ligament": ["cricothyroid membrane"],
	"Ligamenta flava": ["yellow ligaments"],
	"Acromioclavicular ligament": ["AC ligament"],
	"Inferior transverse scapular ligament": ["spinoglenoid ligament"],
	"Ulnar collateral ligament of elbow joint": ["UCL", "Tommy John ligament"],
	"Radial collateral ligament of elbow joint": ["RCL"],
	"Articular disc of distal radio-ulnar joint": ["TFCC", "triangular fibrocartilage"],
	"Scaphotrapeziotrapezoidal ligament": ["STT ligament"],
	"Scapholunate interosseous ligament": ["SL ligament"],
	"Lunotriquetral interosseous ligament": ["LT ligament"],
	"Palmar interphalangeal ligaments": ["volar plates"],
	"Iliofemoral ligament": ["Y ligament"],
	"Ligament of head of femur": ["ligamentum teres"],
	"Inferior pubic ligament": ["arcuate pubic ligament"],
	"Anterior cruciate ligament": ["ACL"],
	"Posterior cruciate ligament": ["PCL"],
	"Tibial collateral ligament": ["MCL"],
	"Fibular collateral ligament": ["LCL"],
	"Meniscotibial ligaments": ["coronary ligaments"],
	"Infrapatellar fat pad": ["Hoffa’s fat pad"],
	"Anterior tibiofibular ligament": ["AITFL"],
	"Posterior tibiofibular ligament": ["PITFL"],
	"Anterior talofibular ligament": ["ATFL"],
	"Calcaneofibular ligament": ["CFL"],
	"Posterior talofibular ligament": ["PTFL"],
	"Plantar calcaneonavicular ligament": ["spring ligament"],
	"Plantar calcaneocuboid ligament": ["short plantar ligament"],
	"Plantar metatarsophalangeal ligaments": ["plantar plates"],
	"Plantar interphalangeal ligaments of foot": ["plantar plates"],
};
