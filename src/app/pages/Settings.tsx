import { Plus } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DynamicFields } from "@/components/incad/dynamic-fields"
import { USERS } from "../mock"
import { PageHeader } from "../AppShell"

const ROLES = ["Admin sistem", "Desainer", "Admin material", "Admin template", "Produksi"]
const initials = (n: string) => n.split(" ").map((x) => x[0]).slice(0, 2).join("")

export default function Settings() {
  return (
    <>
      <PageHeader title="Pengaturan" desc="Pengguna, peran, dan satuan default." />
      <Tabs defaultValue="pengguna">
        <TabsList className="mb-3 bg-background shadow-incad-card ring-1 ring-foreground/8"><TabsTrigger value="pengguna">Pengguna & peran</TabsTrigger><TabsTrigger value="umum">Umum</TabsTrigger></TabsList>
        <TabsContent value="pengguna">
          <Card className="pb-0">
            <CardHeader>
              <CardTitle>Pengguna</CardTitle>
              <CardDescription>Tim internal. Peran menentukan halaman yang bisa diubah.</CardDescription>
            </CardHeader>
            <Table>
              <TableHeader><TableRow><TableHead className="pl-4">Nama</TableHead><TableHead className="w-48">Peran</TableHead></TableRow></TableHeader>
              <TableBody>
                {USERS.map((u) => (
                  <TableRow key={u.email}>
                    <TableCell className="pl-4"><span className="flex items-center gap-3">
                      <Avatar className="size-8"><AvatarFallback className="text-xs">{initials(u.name)}</AvatarFallback></Avatar>
                      <span><span className="font-medium">{u.name}</span><span className="block text-xs text-muted-foreground">{u.email}</span></span></span></TableCell>
                    <TableCell>
                      <Select defaultValue={u.role}><SelectTrigger className="w-44" aria-label={"Peran " + u.name}><SelectValue /></SelectTrigger>
                        <SelectContent>{ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t p-3"><Button variant="outline" size="sm"><Plus /> Undang pengguna</Button></div>
          </Card>
        </TabsContent>
        <TabsContent value="umum">
          <Card className="max-w-xl"><CardHeader><CardTitle>Umum</CardTitle></CardHeader>
            <CardContent>
              <DynamicFields values={{ unit: "mm", cur: "IDR", lang: "id" }} onChange={() => {}} fields={[
                { key: "unit", label: "Satuan ukuran", type: "segmented", options: [{ value: "mm", label: "mm" }, { value: "cm", label: "cm" }] },
                { key: "cur", label: "Mata uang", type: "select", options: [{ value: "IDR", label: "Rupiah (IDR)" }] },
                { key: "lang", label: "Bahasa", type: "segmented", options: [{ value: "id", label: "Indonesia" }, { value: "en", label: "English" }] },
              ]} />
            </CardContent></Card>
        </TabsContent>
      </Tabs>
    </>
  )
}
