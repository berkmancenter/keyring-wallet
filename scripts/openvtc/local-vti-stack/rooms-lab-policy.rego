# The lab's `rooms` policy: the VTC's shipped default (vtc-service/policies/default/rooms.rego,
# VTI 18ef6e34e, byte-identical at the lab's VTI, Fig bf35b6787) with ONE declared fixture deviation. The default refuses a `private` room,
# for members and for the community's own rooms alike; the P1 lab sheet needs one private
# room in the lab community, for the refusal rows (L4). So this policy also allows `private`.
#
# Uploaded and activated by rooms-setup.sh, on the lab VTC only, and only when the private
# room does not exist yet. Never upload it to a community that is not a lab.

package vtc.rooms

import rego.v1

default decision := {"effect": "deny", "with": {
	"code": "not-a-member",
	"reason": "this community hosts rooms for its own members",
}}

eligible if input.actor.member == true

eligible if input.room.communityOwned == true

# The deviation: `private` is in the set (the default denies it with
# `private-tier-not-enabled`).
decision := {"effect": "allow"} if {
	eligible
	input.room.visibility in {"open", "attributed", "private"}
}
