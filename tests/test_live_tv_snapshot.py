from datetime import datetime, timezone
import unittest
from scripts.live_tv_snapshot import project, Stop

def participant(i, name, seed):
    return {"id":str(i), "attributes":{"name":name,"seed":seed,"misc":"never export"}}
def match(i, p1, p2, order, rnd=1, state="open"):
    return {"id":str(i), "attributes":{"identifier":f"M{i}","round":rnd,"state":state,"suggested_play_order":order,"relationships":{"player1":{"data":{"id":str(p1)}},"player2":{"data":{"id":str(p2)}}}}}
def stations(assigned=None):
    return [{"id":str(i),"attributes":{"name":f"Table {i}","match_id":(assigned or {}).get(i),"details":"never export"}} for i in range(1,5)]

class TVTests(unittest.TestCase):
    def setUp(self):
        self.people=[participant(i, f"Player {i}", i) for i in range(1,9)]
        self.now=datetime(2026,12,26,21,tzinfo=timezone.utc)
    def get(self, matches, station_data=None):
        return project(self.people,matches,station_data or stations(),self.now,3)
    def test_authoritative_table_and_ready(self):
        s=self.get([match(10,1,2,2),match(11,3,4,3),match(12,5,6,1),match(13,7,8,0,state="pending")],stations({2:10}))
        self.assertEqual(s["tables"][1]["match"]["players"][0],{"name":"Player 1","seed":1})
        self.assertEqual([m["match"] for m in s["ready"]],["M12","M11"])
        self.assertEqual(s["tables"][0]["status"],"available")
        self.assertNotIn("never export",str(s))
    def test_prestart(self):
        self.assertEqual(self.get([])["phase"],"pre-start")
    def test_completed_not_queued(self):
        s=self.get([match(10,1,2,1,state="complete")])
        self.assertEqual(s["phase"],"complete")
        self.assertEqual(s["ready"],[])
    def test_unknown_station_is_not_invented(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,2,1)],stations({2:99}))
    def test_unknown_participant_fails_closed(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,99,1)])
    def test_duplicate_table_assignment_fails_closed(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,2,1)],stations({1:10,2:10}))

if __name__ == "__main__": unittest.main()
