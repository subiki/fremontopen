from datetime import datetime, timezone
import unittest
from unittest.mock import patch
from scripts.live_tv_snapshot import project, Stop, Client, main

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
        self.assertEqual([m["match"] for m in s["ready"]],["M13","M12","M11"])
        self.assertEqual(s["tables"][0]["status"],"available")
        self.assertNotIn("never export",str(s))
    def test_station_queue_after_reassignment(self):
        s=self.get([match(10,1,2,1),match(11,3,4,3,state="pending"),
                    match(12,5,6,5,state="pending"),match(13,7,8,7),
                    match(14,3,1,9,state="pending"),match(15,3,99,11,state="pending")],
                   stations({1:10,3:13}))
        self.assertEqual([m["match"] for m in s["ready"]],["M11","M12"])
        self.assertEqual(s["tables"][2]["match"]["match"],"M13")
    def test_pending_without_start_not_called(self):
        s=self.get([match(10,1,2,1,state="pending")])
        self.assertEqual(s["phase"],"pre-start")
        self.assertEqual(s["ready"],[])
    def test_payment_mark_is_not_published(self):
        self.people[0]=participant(1,"Player 1* ",1)
        self.people[1]=participant(2,"A*B",2)
        s=self.get([match(10,1,2,1)],stations({1:10}))
        self.assertEqual([p["name"] for p in s["tables"][0]["match"]["players"]],["Player 1","A*B"])
    def test_resumed_main_entrypoint_no_network(self):
        resources={"matches":[match(10,1,2,1,state="complete")],
                   "participants":self.people,"stations":stations()}
        with patch("sys.argv",["collector","--upload","offline","--output","offline.json","--used-before","31"]), \
             patch.dict("os.environ",{"CHALLONGE_API_KEY":"test"}), \
             patch("scripts.live_tv_snapshot.utcnow",return_value=self.now), \
             patch.object(Client,"list",side_effect=lambda name:resources[name]), \
             patch("scripts.live_tv_snapshot.publish") as publish:
            main()
        payload=publish.call_args.args[0]
        self.assertEqual(payload["calls"],31)
        self.assertEqual(payload["phase"],"complete")
    def test_resumed_budget(self):
        self.assertEqual(Client("test", 31).used,31)
        with self.assertRaises(Stop):
            Client("test", 60)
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
