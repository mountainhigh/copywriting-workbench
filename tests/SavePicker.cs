using System;
using System.Text;
using System.Runtime.InteropServices;
public class SavePicker {
 public delegate bool Visit(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Visit f,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,Visit f,IntPtr p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int m,IntPtr p,string str);
 [DllImport("user32.dll", CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] static extern IntPtr ReadCaption(IntPtr h,int m,IntPtr p,StringBuilder str);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int m,IntPtr p,IntPtr l);
 static bool Matches(IntPtr h, int pid, string name) {
  int process; GetWindowThreadProcessId(h,out process);
  var s=new StringBuilder(256);GetClassName(h,s,256);
  return process==pid && IsWindowVisible(h) && s.ToString()==name;
 }
 public static bool Try(int pid, string dest, bool backup) {
  bool saved=false;
  EnumWindows((dialog,p)=>{
   if(!Matches(dialog,pid,"#32770"))return true;
   IntPtr edit=IntPtr.Zero,ok=IntPtr.Zero;
   EnumChildWindows(dialog,(child,unused)=>{
    if(backup && Matches(child,pid,"Button")){
     var caption=new StringBuilder(100);
     ReadCaption(child,13,(IntPtr)100,caption);
     if(caption.ToString().Replace("&","")=="\u53e6\u5b58\u5907\u4efd"){
      PostMessage(child,245,IntPtr.Zero,IntPtr.Zero);
      return false;
     }
    }
    if(GetDlgCtrlID(child)==1001&&Matches(child,pid,"Edit"))edit=child;
    if(GetDlgCtrlID(child)==1&&Matches(child,pid,"Button"))ok=child;
    return true;
   },IntPtr.Zero);
   if(edit==IntPtr.Zero||ok==IntPtr.Zero)return true;
   if(SendMessage(edit,12,IntPtr.Zero,dest)!=IntPtr.Zero)saved=PostMessage(ok,245,IntPtr.Zero,IntPtr.Zero);
   return !saved;
  },IntPtr.Zero);
  return saved;
 }
}
